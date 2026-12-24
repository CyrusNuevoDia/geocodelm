"""PYTHONDONTWRITEBYTECODE=1 /Volumes/Code/CyrusNuevoDia/tweet-lm/.venv/bin/python check.py

Compares net.py with transformers' ModernBERT, on a padded batch spelled in Ettin's whole vocabulary.
"""
import torch
from tokenizers import Tokenizer
from transformers import ModernBertConfig, ModernBertModel

from net import CLS, FIRST, ROOT, SEP, Ettin

folder = ROOT / "data/ettin-17m"
tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
rows = [tokenizer.encode(s).ids for s in (" Paris", " Mt Pleasant Sc", " 牡丹江市", " Нижний Новгород", " 55 Rue De Lille Paris")]
assert rows[0][0] == CLS and rows[0][-1] == SEP
longest = max(map(len, rows))
pad = 50283
theirs = torch.tensor([r + [pad] * (longest - len(r)) for r in rows])
state = {k.removeprefix("model."): v for k, v in torch.load(folder / "pytorch_model.bin", weights_only=True).items() if k.startswith("model.")}
reference = ModernBertModel(ModernBertConfig.from_pretrained(folder, attn_implementation="eager"))
print(reference.load_state_dict(state, strict=False))
reference.eval()

whole = Ettin(50368 + FIRST).eval()
whole.load_pretrained(list(range(50368)))
ours = torch.where(theirs == pad, 0, theirs + FIRST)
with torch.no_grad():
    a, b = reference(theirs, attention_mask=(theirs != pad).long()).last_hidden_state, whole(ours)
mask = theirs != pad
print("largest difference", (a - b)[mask].abs().max().item(), "of values up to", a[mask].abs().max().item())
