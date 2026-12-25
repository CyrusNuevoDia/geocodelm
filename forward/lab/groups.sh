#!/bin/sh
# groups.sh   ->   results.tsv by experiment (names that differ only in their last digit): seeds, then mean of `read` (lowest to highest), and mean pairs, by population / evenly
cd "$(dirname "$0")"
awk -F'\t' 'NR>1{g=$2;sub(/[0-9]+$/,"",g); if(!(g in n))order[++k]=g; n[g]++; r=$9; s[g]+=r; if(!(g in lo)||r<lo[g])lo[g]=r; if(!(g in hi)||r>hi[g])hi[g]=r; st[g]=$6; split($11,a,"/");split($13,b,"/");split($15,c,"/");split($16,d,"/"); la[g]+=a[1];lb[g]+=a[2];oa[g]+=b[1];ob[g]+=b[2];ta[g]+=c[1];tb[g]+=c[2];fa[g]+=d[1];fb[g]+=d[2]; note[g]=$3}
END{for(i=1;i<=k;i++){g=order[i];m=n[g];printf "%-14s %d seeds %6d steps  read %.2f (%.2f-%.2f)  latin %.1f/%.1f  other %.1f/%.1f  typo %.1f/%.1f  latin found %.1f/%.1f  %s\n",g,m,st[g],s[g]/m,lo[g],hi[g],la[g]/m,lb[g]/m,oa[g]/m,ob[g]/m,ta[g]/m,tb[g]/m,fa[g]/m,fb[g]/m,note[g]}}' results.tsv
