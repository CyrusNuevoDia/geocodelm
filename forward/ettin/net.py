"""Ettin as the query encoder, on the vocabulary that vocabulary.py cut."""
import json
import sys
from pathlib import Path

import torch
import torch.nn.functional as F
from torch import nn

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
WORK = HERE / "work"
sys.path.insert(0, str(HERE / "base/train"))
import model as M  # noqa: E402  forward/encoder's, as of 11:35

D, WIDE, HEADS, LAYERS, THETA = 256, 384, 4, 7, 160_000.0
FIRST = 3  # after padding, CLS and SEP
CLS, SEP = 50281, 50282  # in Ettin's own numbering


def rotations(length):
    """Cosines and sines for rotary positions. Our searches are far shorter than Ettin's local window, so all its layers behave alike."""
    angle = torch.arange(length)[:, None] / THETA ** (torch.arange(0, D // HEADS, 2) / (D // HEADS))
    angle = torch.cat([angle, angle], 1)
    return angle.cos(), angle.sin()


def rotate(x, turn):
    a, b = x.chunk(2, -1)
    cos, sin = (t[: x.shape[2]].to(x.dtype) for t in turn)
    return x * cos + torch.cat([-b, a], -1) * sin


class Layer(nn.Module):
    def __init__(self, first, drop):
        super().__init__()
        self.drop = drop
        self.attn_norm = nn.Identity() if first else nn.LayerNorm(D, bias=False)
        self.qkv, self.out = M.Linear(D, 3 * D, False), M.Linear(D, D, False)
        self.mlp_norm = nn.LayerNorm(D, bias=False)
        self.up, self.down = M.Linear(D, 2 * WIDE, False), M.Linear(WIDE, D, False)

    def forward(self, x, seen, turn):
        b, t, _ = x.shape
        q, k, v = self.qkv(self.attn_norm(x)).view(b, t, 3, HEADS, D // HEADS).permute(2, 0, 3, 1, 4)
        a = F.scaled_dot_product_attention(rotate(q, turn), rotate(k, turn), v, attn_mask=seen)
        x = x + F.dropout(self.out(a.transpose(1, 2).reshape(b, t, D)), self.drop, self.training)
        value, gate = self.up(self.mlp_norm(x)).chunk(2, -1)
        return x + F.dropout(self.down(F.gelu(value) * gate), self.drop, self.training)


class Ettin(nn.Module):
    def __init__(self, pieces, drop=0.0):
        super().__init__()
        self.pieces = M.Table(pieces, D, 0.06)
        self.norm = nn.LayerNorm(D, bias=False)
        self.layers = nn.ModuleList(Layer(i == 0, drop) for i in range(LAYERS))
        self.final = nn.LayerNorm(D, bias=False)
        for name, t in zip(("cos", "sin"), rotations(64)):
            self.register_buffer(name, t, persistent=False)

    def forward(self, tokens):
        seen = (tokens != 0)[:, None, None]
        x = self.norm(self.pieces(tokens))
        for layer in self.layers:
            x = layer(x, seen, (self.cos, self.sin))
        return self.final(x)

    def load_pretrained(self, old):
        """`old` lists Ettin's id for each of our pieces from FIRST on."""
        s = torch.load(ROOT / "data/ettin-17m/pytorch_model.bin", weights_only=True)
        table = s["model.embeddings.tok_embeddings.weight"]
        with torch.no_grad():
            self.pieces.weight[0] = 0
            self.pieces.weight[1:FIRST] = table[[CLS, SEP]]
            self.pieces.weight[FIRST:] = table[old]
        names = {"attn_norm": "attn_norm", "qkv": "attn.Wqkv", "out": "attn.Wo", "mlp_norm": "mlp_norm", "up": "mlp.Wi", "down": "mlp.Wo"}
        state = {"norm.weight": s["model.embeddings.norm.weight"], "final.weight": s["model.final_norm.weight"], "pieces.weight": self.pieces.weight.data}
        for i in range(LAYERS):
            state |= {f"layers.{i}.{ours}.weight": s[f"model.layers.{i}.{theirs}.weight"] for ours, theirs in names.items() if i or ours != "attn_norm"}
        self.load_state_dict(state)


class Query(nn.Module):
    """Same three outputs, and the same pooling, as the letter-level encoder."""

    def __init__(self, c, pieces):
        super().__init__()
        self.body = Ettin(pieces, c.drop)
        self.focus, self.out, self.none = M.Linear(D, 1), M.Linear(D, c.D), M.Linear(D, 1)

    def forward(self, tokens):
        h = self.body(tokens)
        a = self.focus(h).squeeze(-1).masked_fill(tokens == 0, -1e4).softmax(-1)
        pooled = (h * a[..., None]).sum(1)
        return F.normalize(self.out(pooled).float(), dim=-1), h, self.none(pooled).squeeze(-1)


def vocabulary():
    return json.loads((WORK / "pieces.json").read_text())
