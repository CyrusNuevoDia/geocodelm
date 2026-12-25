"""The matcher: a query encoder, a place encoder cheap enough to run 238k times at startup, and a pair reranker."""
import torch
import torch.nn as nn
import torch.nn.functional as F

from data import MAX, VOCAB

EDGE = 8  # positions this far from either end of a name get their own weight
QUERY_MAX, NAME_MAX = MAX, 32
PAIR_MAX = 24  # letters of a name the reranker reads
POPULATIONS = 26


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
    """A place is a weighted sum of vectors for its letter trigrams, plus its country. Trigram vectors are shared, so they are computed once."""

    def __init__(self, c, letters, countries):
        super().__init__()
        self.letters = letters
        self.up, self.down = Linear(3 * c.char, c.trigram), Linear(c.trigram, c.D)
        self.gate = nn.Parameter(torch.ones(EDGE * EDGE))
        self.country = Table(countries, c.D, 0.1)
        self.prior = nn.Parameter(torch.zeros(POPULATIONS))
        self.scale = nn.Parameter(torch.tensor(3.0))

    def trigrams(self, spelled):
        return self.down(F.relu(self.up(self.letters(spelled).flatten(1))))

    def forward(self, table, trigram, edge, country, population):
        x = F.embedding(trigram, table) * (self.gate[edge] * (trigram > 0))[..., None]
        return F.normalize(x.sum(1) + self.country(country), dim=-1), self.prior[population]


class Reranker(nn.Module):
    """Reads the query's encoding and one candidate's trigrams side by side."""

    def __init__(self, c):
        super().__init__()
        d = c.pair
        self.query, self.name, self.country = Linear(c.d, d), Linear(c.D, d), Linear(c.D, d)
        self.population = nn.Parameter(torch.randn(POPULATIONS, d) * 0.1)
        self.query_position = nn.Parameter(torch.randn(QUERY_MAX, d) * 0.1)
        self.name_position = nn.Parameter(torch.randn(PAIR_MAX, d) * 0.1)
        self.blocks = nn.ModuleList(Attention(d, 2 * d, c.pair_heads, c.drop / 2) for _ in range(c.pair_blocks))
        self.norm, self.out = nn.LayerNorm(d), Linear(d, 1)
        self.trust = nn.Parameter(torch.tensor(0.5))

    def forward(self, h, query_pad, table, trigram, country, population, score):
        """h: B×T×d. trigram: B×K×L. The rest: B×K, or B×K×D for country vectors."""
        b, k, n = trigram.shape
        head = self.country(country) + self.population[population]
        name = F.embedding(trigram, self.name(table)) + self.name_position[:n]
        query = (self.query(h) + self.query_position[: h.shape[1]])[:, None].expand(-1, k, -1, -1)
        x = torch.cat([head[:, :, None], query, name], 2).flatten(0, 1)
        pad = torch.cat([torch.zeros_like(trigram[:, :, :1], dtype=torch.bool), query_pad[:, None].expand(-1, k, -1), trigram == 0], 2).flatten(0, 1)
        for block in self.blocks:
            x = block(x, pad)
        return self.out(self.norm(x[:, 0])).view(b, k).float() + self.trust * score


class Matcher(nn.Module):
    def __init__(self, c, countries):
        super().__init__()
        self.letters = Table(VOCAB, c.char, 1.0)
        self.query, self.places, self.reranker = Query(c, self.letters), Places(c, self.letters, countries), Reranker(c)
