"""The matcher: a deep query encoder that runs once, a place encoder cheap enough to run 238k times at startup, and a light
reader that checks each shortlisted name against the query's letter states."""
import torch
import torch.nn as nn
import torch.nn.functional as F

from data import MAX, VOCAB

EDGE = 8  # positions this far from either end of a name get their own weight
QUERY_MAX, NAME_MAX = MAX, 32
READ_MAX = 20  # letters of a name the reader sees
POPULATIONS = 26
BEHIND = 20.0  # a search score this far behind the best says no more than that
SPECIAL = 4  # padding, unknown, space and comma: all of them end a word


class Linear(nn.Module):
    def __init__(self, a, b, bias=True):
        super().__init__()
        self.weight = nn.Parameter(torch.randn(b, a) / a**0.5)
        self.bias = nn.Parameter(torch.zeros(b)) if bias else None

    def forward(self, x):
        return F.linear(x, self.weight.to(x.dtype), None if self.bias is None else self.bias.to(x.dtype))


class Table(nn.Module):
    def __init__(self, n, d, std=1.0):
        super().__init__()
        self.weight = nn.Parameter(torch.randn(n, d) * std)

    def forward(self, i):
        return F.embedding(i, self.weight)


class Feed(nn.Module):
    def __init__(self, d, wide):
        super().__init__()
        self.norm, self.up, self.down = nn.LayerNorm(d), Linear(d, wide), Linear(wide, d)

    def forward(self, x):
        return self.down(F.relu(self.up(self.norm(x))))


class Attention(nn.Module):
    def __init__(self, d, wide, heads):
        super().__init__()
        self.heads = heads
        self.norm, self.qkv, self.out, self.feed = nn.LayerNorm(d), Linear(d, 3 * d), Linear(d, d), Feed(d, wide)

    def forward(self, x, pad, drop):
        b, t, d = x.shape
        q, k, v = self.qkv(self.norm(x)).view(b, t, 3, self.heads, d // self.heads).permute(2, 0, 3, 1, 4)
        y = F.scaled_dot_product_attention(q, k, v, attn_mask=~pad[:, None, None])
        x = x + drop(self.out(y.transpose(1, 2).reshape(b, t, d)))
        return x + drop(self.feed(x))


class Convolution(nn.Module):
    WIDTH = 5

    def __init__(self, d, wide):
        super().__init__()
        self.depth, self.feed = nn.Parameter(torch.randn(self.WIDTH, d) * 0.2), Feed(d, wide)

    def forward(self, x, pad, drop):
        y = x.masked_fill(pad[..., None], 0).transpose(1, 2)
        y = F.conv1d(y, self.depth.T[:, None], padding=self.WIDTH // 2, groups=x.shape[2]).transpose(1, 2)
        return x + drop(self.feed(y))


class Dropout:
    """Draws every mask of a pass at once: twelve small draws cost twelve times the CPU work."""

    def __init__(self, like, chance, count):
        self.masks = iter(like.new_empty(count, *like.shape).bernoulli_(1 - chance).div_(1 - chance)) if chance else None

    def __call__(self, x):
        return x * next(self.masks) if self.masks else x


class Query(nn.Module):
    def __init__(self, c, letters):
        super().__init__()
        d = c.d
        self.letters, self.up, self.position, self.drop = letters, Linear(c.char, d), nn.Parameter(torch.randn(QUERY_MAX, d) * 0.02), c.drop
        self.blocks = nn.ModuleList(Convolution(d, c.wide) if k == "c" else Attention(d, c.wide, c.heads) for k in c.blocks)
        self.norm, self.focus, self.out = nn.LayerNorm(d), Linear(d, 1), Linear(d, c.D)
        self.none = Linear(d, 1)

    def forward(self, tokens):
        pad = tokens == 0
        h = self.up(self.letters(tokens)) + self.position[: tokens.shape[1]]
        h = h.to(self.blocks[0].feed.up.weight.dtype)
        drop = Dropout(h, self.drop if self.training else 0, sum(1 if isinstance(block, Convolution) else 2 for block in self.blocks))
        for block in self.blocks:
            h = block(h, pad, drop)
        short = h.dtype
        h = self.norm(h.float())
        a = self.focus(h).squeeze(-1).masked_fill(pad, -1e4).softmax(-1)
        pooled = (h * a[..., None]).sum(1)
        return F.normalize(self.out(pooled), dim=-1), h.to(short), self.none(pooled).squeeze(-1)


class Places(nn.Module):
    """A place is a weighted sum of vectors for its letter trigrams, plus its country and region. Trigram vectors are shared, so they are computed once."""

    def __init__(self, c, letters, countries):
        super().__init__()
        self.letters = letters
        self.up, self.down = Linear(3 * c.char, c.trigram), Linear(c.trigram, c.D)
        self.gate = nn.Parameter(torch.ones(EDGE * EDGE))
        self.country = Table(countries, c.D, 0.1)
        self.region = Linear(c.D, c.D)
        self.prior = nn.Parameter(torch.zeros(POPULATIONS))
        self.scale = nn.Parameter(torch.tensor(4.0))

    def trigrams(self, spelled):
        return self.down(F.relu(self.up(self.letters(spelled).flatten(1).float())))

    def regions(self, table, trigram):
        """One vector per region, from the letters of its name."""
        known = trigram > 0
        return self.region((F.embedding(trigram, table) * known[..., None]).sum(1) / known.sum(1, keepdim=True).clamp(min=1).sqrt())

    def forward(self, table, regions, trigram, edge, country, region, population):
        # A product instead of self.gate[edge]: adding 160,000 gradients into 64 cells one by one was a quarter of a step on an H100.
        gate = F.one_hot(edge, EDGE * EDGE).float() @ self.gate.float()
        x = F.embedding_bag(trigram, table, mode="sum", per_sample_weights=gate, padding_idx=0)
        return F.normalize(x + self.country(country) + F.embedding(region, regions), dim=-1), self.prior[population].float()


class ReaderBlock(nn.Module):
    """Attention from a candidate's tokens to the query's letters and to each other, in one softmax."""

    def __init__(self, c):
        super().__init__()
        d = c.pair
        self.heads = c.pair_heads
        self.norm, self.qkv, self.memory, self.out, self.feed = nn.LayerNorm(d), Linear(d, 3 * d), Linear(c.d, 2 * d), Linear(d, d), Feed(d, c.pair_wide)
        # Extra attention, per head, where letters match and where whole trigrams match.
        self.match = nn.Parameter(torch.full((2, c.pair_heads), c.match))

    def far(self, h):
        """Keys and values of every query's letters, B×2×heads×T×e. All groups of pairs share them."""
        return self.memory(h).view(*h.shape[:2], 2, self.heads, -1).permute(0, 2, 3, 1, 4)

    def forward(self, x, far, same, pad):
        """x: P×m×d. far: P×2×heads×T×e. same: 2×P×1×m×T. pad: P×1×1×(T+m), a large negative number where there is no letter."""
        p, m, d = x.shape
        q, key, value = self.qkv(self.norm(x)).view(p, m, 3, self.heads, -1).permute(2, 0, 3, 1, 4)
        boost = same[0] * self.match[0][:, None, None] + same[1] * self.match[1][:, None, None]
        # Written out: in float16 this beat Metal's scaled_dot_product_attention by a sixth, forward and backward.
        score = q * q.shape[-1] ** -0.5 @ torch.cat([far[:, 0], key], 2).mT + F.pad(boost, (0, m)) + pad
        y = score.softmax(-1) @ torch.cat([far[:, 1], value], 2)
        x = x + self.out(y.transpose(1, 2).reshape(p, m, d))
        return x + self.feed(x)


class Reader(nn.Module):
    """Scores each candidate by reading its letter trigrams against the query's letter states, which are computed once."""

    @staticmethod
    def groups(letters):
        """Training sorts pairs by the length of the name and reads them in groups: up to this share of the pairs, this many letters.
        The limits come from the training mix, and are fixed because asking the GPU for lengths would stall it. A batch that
        exceeds one loses the last letters of a few names."""
        short, middle = (8, 10) if letters <= 8 else (10, 14) if letters <= 16 else (12, READ_MAX)
        return (0.4, short), (0.75, middle), (1.0, READ_MAX)

    def __init__(self, c, countries):
        super().__init__()
        d = c.pair
        self.name, self.region, self.country = Linear(c.D, d), Linear(c.D, d), Table(countries, d, 0.1)
        self.population = nn.Parameter(torch.randn(POPULATIONS, d) * 0.1)
        self.position = nn.Parameter(torch.randn(READ_MAX, d) * 0.1)
        self.blocks = nn.ModuleList(ReaderBlock(c) for _ in range(c.pair_blocks))
        self.norm, self.out = nn.LayerNorm(d), Linear(d, 1)
        self.trust, self.lift = nn.Parameter(torch.tensor(0.2)), nn.Parameter(torch.tensor(0.0))

    def forward(self, h, tokens, table, spelled, regions, trigram, country, region, population, score):
        """h: B×T×d. trigram: B×K×L. The rest: B×K. `score` says how far each candidate is from a perfect search match, so it is at most about 0."""
        b, k, _ = trigram.shape
        trigram, country, region, population = trigram.flatten(0, 1), country.flatten(), region.flatten(), population.flatten()
        order = (trigram > 0).sum(1).argsort()
        # Which query letters equal which name letters, and which whole trigrams do. Any word ending counts as the same ending.
        wrap = F.pad(tokens, (1, 1)).int()
        our_middle, our_sides = wrap[:, 1:-1], sides(wrap[:, :-2], wrap[:, 2:])
        their_middle, their_sides = spelled[:, 1].int(), sides(spelled[:, 0].int(), spelled[:, 2].int())
        their_middle = torch.where(their_middle < SPECIAL, -1, their_middle)
        blank = (tokens == 0) * -1e4
        names, places = self.name(table.to(h.dtype)), self.region(regions.to(h.dtype))
        fars = [block.far(h) for block in self.blocks]
        logits = []
        start = 0
        for share, n in self.groups(tokens.shape[1]) if self.training else [(1.0, READ_MAX)]:
            end = int(b * k * share)
            at = order[start:end]
            start = end
            query, spelling = at // k, trigram[at, :n]
            head = self.country(country[at]) + self.population[population[at]]
            x = torch.cat([head[:, None], F.embedding(region[at], places)[:, None], F.embedding(spelling, names) + self.position[:n]], 1)
            letter = their_middle[spelling][:, :, None] == our_middle[query][:, None]
            whole = (their_sides[spelling][:, :, None] == our_sides[query][:, None]) & letter
            same = F.pad(torch.stack([letter, whole]), (0, 0, 2, 0))[:, :, None].to(h.dtype)
            pad = torch.cat([blank[query], F.pad((spelling == 0) * -1e4, (2, 0))], 1)[:, None, None].to(h.dtype)
            for block, far in zip(self.blocks, fars):
                x = block(x, far[query], same, pad)
            logits.append(self.out(self.norm(x[:, 0])).squeeze(-1).float())
        logits = torch.cat(logits)[order.argsort()].view(b, k)
        nearest = score.max(1, keepdim=True).values
        return logits + self.trust * (score - nearest).clamp(min=-BEHIND) - self.lift * torch.log1p((-nearest).clamp(min=0))


def sides(before, after):
    """The two outer letters of a trigram as one number, with every word ending folded to 0."""
    return torch.where(before < SPECIAL, 0, before) * VOCAB + torch.where(after < SPECIAL, 0, after)


class Matcher(nn.Module):
    def __init__(self, c, countries):
        super().__init__()
        self.letters = Table(VOCAB, c.char, 1.0)
        self.query, self.places, self.reader = Query(c, self.letters), Places(c, self.letters, countries), Reader(c, countries)
