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


class Quantised(torch.autograd.Function):
    """Rounds weights to multiples of `coarse` times their RMS. Entropy coding then sets the size, not a bit width."""

    @staticmethod
    def forward(ctx, w, coarse):
        step = w.pow(2).mean().sqrt() * coarse
        return (w / step).round() * step

    @staticmethod
    def backward(ctx, g):
        return g, None


class Base(nn.Module):
    coarse = 0.0  # 0 trains in floating point

    def w(self, weight):
        return Quantised.apply(weight, Base.coarse) if Base.coarse else weight


class Linear(Base):
    def __init__(self, a, b, bias=True):
        super().__init__()
        self.weight = nn.Parameter(torch.randn(b, a) / a**0.5)
        self.bias = nn.Parameter(torch.zeros(b)) if bias else None

    def forward(self, x):
        return F.linear(x, self.w(self.weight), self.bias)


class Table(Base):
    def __init__(self, n, d, std=1.0):
        super().__init__()
        self.weight = nn.Parameter(torch.randn(n, d) * std)

    def forward(self, i):
        return F.embedding(i, self.w(self.weight))


class Feed(nn.Module):
    def __init__(self, d, wide):
        super().__init__()
        self.norm, self.up, self.down = nn.LayerNorm(d), Linear(d, wide), Linear(wide, d)

    def forward(self, x):
        return self.down(F.relu(self.up(self.norm(x))))


class Attention(nn.Module):
    def __init__(self, d, wide, heads, drop):
        super().__init__()
        self.heads, self.drop = heads, drop
        self.norm, self.qkv, self.out, self.feed = nn.LayerNorm(d), Linear(d, 3 * d), Linear(d, d), Feed(d, wide)

    def forward(self, x, pad):
        b, t, d = x.shape
        q, k, v = self.qkv(self.norm(x)).view(b, t, 3, self.heads, d // self.heads).permute(2, 0, 3, 1, 4)
        a = (q @ k.transpose(-1, -2)) * (d // self.heads) ** -0.5
        a = a.masked_fill(pad[:, None, None], -1e4).softmax(-1)
        x = x + F.dropout(self.out((a @ v).transpose(1, 2).reshape(b, t, d)), self.drop, self.training)
        return x + F.dropout(self.feed(x), self.drop, self.training)


class Convolution(nn.Module):
    WIDTH = 5

    def __init__(self, d, wide, drop):
        super().__init__()
        self.drop = drop
        self.depth, self.feed = nn.Parameter(torch.randn(self.WIDTH, d) * 0.2), Feed(d, wide)

    def forward(self, x, pad):
        t = x.shape[1]
        y = F.pad(x.masked_fill(pad[..., None], 0), (0, 0, self.WIDTH // 2, self.WIDTH // 2))
        y = sum(y[:, i : i + t] * self.depth[i] for i in range(self.WIDTH))
        return x + F.dropout(self.feed(y), self.drop, self.training)


class Query(nn.Module):
    def __init__(self, c, letters):
        super().__init__()
        d = c.d
        self.letters, self.up, self.position = letters, Linear(c.char, d), nn.Parameter(torch.randn(QUERY_MAX, d) * 0.02)
        self.blocks = nn.ModuleList(Convolution(d, c.wide, c.drop) if k == "c" else Attention(d, c.wide, c.heads, c.drop) for k in c.blocks)
        self.norm, self.focus, self.out = nn.LayerNorm(d), Linear(d, 1), Linear(d, c.D)
        self.none = Linear(d, 1)

    def forward(self, tokens):
        pad = tokens == 0
        h = self.up(self.letters(tokens)) + self.position[: tokens.shape[1]]
        for block in self.blocks:
            h = block(h, pad)
        h = self.norm(h)
        a = self.focus(h).squeeze(-1).masked_fill(pad, -1e4).softmax(-1)
        pooled = (h * a[..., None]).sum(1)
        return F.normalize(self.out(pooled).float(), dim=-1), h, self.none(pooled).squeeze(-1)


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
        return self.down(F.relu(self.up(self.letters(spelled).flatten(1))))

    def regions(self, table, trigram):
        """One vector per region, from the letters of its name."""
        known = trigram > 0
        return self.region((F.embedding(trigram, table) * known[..., None]).sum(1) / known.sum(1, keepdim=True).clamp(min=1).sqrt())

    def forward(self, table, regions, trigram, edge, country, region, population):
        x = F.embedding(trigram, table) * (self.gate[edge] * (trigram > 0))[..., None]
        return F.normalize(x.sum(1) + self.country(country) + F.embedding(region, regions), dim=-1), self.prior[population]


class ReaderBlock(nn.Module):
    """Attention from a candidate's tokens to the query's letters and to each other, in one softmax."""

    def __init__(self, c):
        super().__init__()
        d = c.pair
        self.heads = c.pair_heads
        self.norm, self.qkv, self.memory, self.out, self.feed = nn.LayerNorm(d), Linear(d, 3 * d), Linear(c.d, 2 * d), Linear(d, d), Feed(d, c.pair_wide)
        # Extra attention, per head, where letters match and where whole trigrams match.
        self.match = nn.Parameter(torch.zeros(2, c.pair_heads))

    def forward(self, x, h, pad, same):
        b, k, m, d = x.shape
        n, e = self.heads, d // self.heads
        q, key, value = self.qkv(self.norm(x)).view(b, k, m, 3, n, e).permute(3, 0, 1, 4, 2, 5)
        far_key, far_value = self.memory(h).view(b, -1, 2, n, e).permute(2, 0, 3, 1, 4)
        t = h.shape[1]
        q = q * e**-0.5
        far = (q.transpose(1, 2).reshape(b, n, k * m, e) @ far_key.transpose(-1, -2)).view(b, n, k, m, t).transpose(1, 2)
        far = far + same[0] * self.match[0][:, None, None] + same[1] * self.match[1][:, None, None]
        a = torch.cat([far, q @ key.transpose(-1, -2)], -1).masked_fill(pad, -1e4).softmax(-1)
        y = (a[..., :t].transpose(1, 2).reshape(b, n, k * m, t) @ far_value).view(b, n, k, m, e).transpose(1, 2) + a[..., t:] @ value
        x = x + self.out(y.transpose(2, 3).reshape(b, k, m, d))
        return x + self.feed(x)


class Reader(nn.Module):
    """Scores each candidate by reading its letter trigrams against the query's letter states, which are computed once."""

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
        n = trigram.shape[2]
        head = self.country(country) + self.population[population]
        name = F.embedding(trigram, self.name(table)) + self.position[:n]
        x = torch.cat([head[:, :, None], self.region(F.embedding(region, regions))[:, :, None], name], 2)
        # Which query letters equal which name letters, and which whole trigrams do. Any word ending counts as the same ending.
        wrap = F.pad(tokens, (1, 1))
        ours = torch.stack([wrap[:, :-2], wrap[:, 1:-1], wrap[:, 2:]], -1)
        ours, theirs = (torch.where(z < SPECIAL, 0, z) for z in (ours, F.embedding(trigram, spelled)))
        equal = ours[:, None, None] == theirs[:, :, :, None]
        letter = equal[..., 1] & (ours[:, None, None, :, 1] > 0)
        same = torch.stack([letter, equal.all(-1) & letter])
        same = F.pad(same, (0, 0, 2, 0))[:, :, :, None].to(x.dtype)
        ending = F.pad(trigram == 0, (2, 0))[:, :, None, None]
        pad = torch.cat([(tokens == 0)[:, None, None, None].expand(-1, x.shape[1], -1, -1, -1), ending], -1)
        for block in self.blocks:
            x = block(x, h, pad, same)
        nearest = score.max(1, keepdim=True).values
        return self.out(self.norm(x[:, :, 0])).squeeze(-1).float() + self.trust * (score - nearest).clamp(min=-BEHIND) - self.lift * torch.log1p((-nearest).clamp(min=0))


class Matcher(nn.Module):
    def __init__(self, c, countries):
        super().__init__()
        self.letters = Table(VOCAB, c.char, 1.0)
        self.query, self.places, self.reader = Query(c, self.letters), Places(c, self.letters, countries), Reader(c, countries)
