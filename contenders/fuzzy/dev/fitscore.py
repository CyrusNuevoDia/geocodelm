# Which few features separate right answers from made-up names at a 5% false-accept rate?
import json,sys,numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.model_selection import cross_val_predict
D=[r for r in json.load(open(sys.argv[1])) if not r["exact"]]
Dall=json.load(open(sys.argv[1]))
kinds=["latin","other","typo"] if any(r["kind"]=="latin" for r in Dall) else ["alias-known-latin","alias-new-latin","alias-known-other","alias-new-other","typo"]
tot={k:sum(r["kind"]==k for r in Dall) for k in kinds}
ex={k:sum(r["kind"]==k and r["exact"] and r["ok"] for r in Dall) for k in kinds}
def report(name,s,rows=D):
    s=np.asarray(s,float);nf=sum(r["kind"]=="fake" for r in Dall)
    f=np.sort(s[[r["kind"]=="fake" for r in rows]])[::-1];cut=f[int(nf*.05)]
    res={k:100*(ex[k]+sum(1 for r,x in zip(rows,s) if r["kind"]==k and r["ok"] and x>cut))/tot[k] for k in kinds}
    nl={}
    for r,x in zip(rows,s):
        if r["kind"].startswith("fake-"): nl.setdefault(r["kind"][5:],[]).append(x>cut)
    print(name.ljust(26),{k:round(v,1) for k,v in res.items()},"nonLatin fakes %.0f%%"%(100*np.mean([np.mean(v) for v in nl.values()])) if nl else "")
A=lambda k:np.array([r[k] for r in D],float)
via=np.array([r["via"] for r in D]);lat=np.array([r["kind"] in("typo","latin","fake") or "latin" in r["kind"] for r in D])
score,ch,co,pr,ln,le,mg,same,w=map(A,["score","chance","cost","prior","len","letters","margin","same","words"])
report("score",score)
report("score, latin sound -4",score-4*((via!="typo")&lat))
for k in (.1,.2,.3,.5): report(f"score - {k} cost",score-k*co)
for k in (.1,.2,.3): report(f"score + {k} margin",score+k*np.minimum(mg,10))
report("ratio",(ch-pr-co)/np.maximum(ln,1))
report("score/sqrt len",(ch-pr-co)/np.sqrt(np.maximum(ln,1)))
real=np.array([r["ok"] for r in D]);fk=np.array([r["kind"]=="fake" for r in D])
use=real&lat|fk
vs=["typo","plain","abjad","pinyin","japanese","korean"]
def feats(extra):
    X=[ch,co,pr]+[(via==v)*1. for v in vs]
    if "len" in extra: X+=[ln]
    if "margin" in extra: X+=[np.minimum(mg,10)]
    if "words" in extra: X+=[w]
    if "costpl" in extra: X+=[co/np.maximum(ln,1),ch/np.maximum(ln,1)]
    if "same" in extra: X+=[same]
    if "typox" in extra: X+=[co*(via=="typo"),ch*(via=="typo"),pr*(via=="typo")]
    return np.stack(X,1)
for e in ([],["len"],["margin"],["len","margin","words"],["len","margin","words","costpl"],["len","margin","costpl","same"],["len","margin","costpl","same","typox"]):
    X=feats(e);m=LogisticRegression(max_iter=5000,C=1)
    s=np.full(len(D),-99.);s[use]=cross_val_predict(m,X[use],real[use],cv=5,method="decision_function");m.fit(X[use],real[use]);s[~use]=m.decision_function(X[~use]);report("LR "+"+".join(e),s)
    print("    ",dict(zip(["chance","cost","prior"]+vs+e,np.round(m.coef_[0],2))))
X=feats(["len","margin","words","costpl","same"]);m=HistGradientBoostingClassifier(max_depth=4,max_iter=150,learning_rate=.06)
s=np.full(len(D),-99.);s[use]=cross_val_predict(m,X[use],real[use],cv=5,method="decision_function");m.fit(X[use],real[use]);s[~use]=m.decision_function(X[~use]);report("GBM",s)
