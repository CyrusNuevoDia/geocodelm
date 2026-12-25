// native exploration of the name codec: how small, how fast
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <stdint.h>
#include <time.h>
typedef uint8_t u8; typedef uint16_t u16; typedef uint32_t u32;
#define NMAX 12
static u8 text[4000000]; static u16 region[300000], country[300000];
static int code[256], len[256];
static int freq[512], par[512], bitp[512], node_id[256][24];
#define BITS 22
typedef struct { u16 p; u16 n; } Slot;
static Slot *tab[NMAX];
static float st[NMAX], W[64*NMAX*64];
int main(int argc,char**argv){
  FILE*f=fopen("work/names.txt","rb"); int n=fread(text,1,sizeof text,f); fclose(f);
  f=fopen("work/name_region.bin","rb"); fread(region,2,300000,f); fclose(f);
  f=fopen("work/name_country.bin","rb"); fread(country,2,300000,f); fclose(f);
  float lr=argc>1?atof(argv[1]):0.02; int limit=argc>2?atoi(argv[2]):255; float init=argc>3?atof(argv[3]):0.3; unsigned mask=argc>4?strtoul(argv[4],0,16):0xfff;
  // huffman tree over bytes
  int alive[512],m=0; for(int i=0;i<256;i++)freq[i]=0; for(int i=0;i<n;i++)freq[text[i]]++;
  for(int i=0;i<256;i++) if(freq[i]) alive[m++]=i; int nx=256;
  while(m>1){ for(int k=0;k<2;k++){int b=k;for(int j=k+1;j<m;j++) if(freq[alive[j]]<freq[alive[b]]) b=j; int t=alive[k];alive[k]=alive[b];alive[b]=t;}
    freq[nx]=freq[alive[0]]+freq[alive[1]]; par[alive[0]]=par[alive[1]]=nx; bitp[alive[0]]=0;bitp[alive[1]]=1; alive[0]=nx++; alive[1]=alive[--m]; }
  int root=nx-1; double dec=0;
  static int path[256][32],pbit[256][32];
  for(int c=0;c<256;c++) if(freq[c]){int l=0,x=c;while(x!=root){path[c][l]=par[x]-256;pbit[c][l]=bitp[x];l++;x=par[x];} len[c]=l; dec+=(double)l*freq[c]; }
  int ctxs[NMAX],N=0; for(int i=0;i<12;i++) if(mask>>i&1) ctxs[N++]=i;
  for(int i=0;i<N;i++){tab[i]=malloc(sizeof(Slot)<<BITS); for(int j=0;j<1<<BITS;j++){tab[i][j].p=32768;tab[i][j].n=0;}}
  int NW=256*8; float*WW=malloc(sizeof(float)*NW*(N+1)); for(int i=0;i<NW*(N+1);i++)WW[i]=init;
  double bits=0; int name=0; u32 word=0,prev=0,prev2=0; u32 h4=0; clock_t t0=clock(); int pos=0;
  // APM
  static float apm[256*1024][33]; for(int i=0;i<256*1024;i++)for(int j=0;j<33;j++)apm[i][j]=1/(1+expf(-(j-16)/2.0));
  for(int i=0;i<n;i++){
    u32 c1=i?text[i-1]:10,c2=i>1?text[i-2]:10,c3=i>2?text[i-3]:10,c4=i>3?text[i-4]:10,c5=i>4?text[i-5]:10,c6=i>5?text[i-6]:10;
    if(pos<1){c1=10;} if(pos<2)c2=10; if(pos<3)c3=10; if(pos<4)c4=10; if(pos<5)c5=10; if(pos<6)c6=10; // nothing crosses names
    u32 h[NMAX]; int C=country[name],R=region[name]; u32 all[12]={
      1, c1|(pos==0)<<8, c1|c2<<8, c1|c2<<8|c3<<16, c1|c2<<8|c3<<16|c4<<24, (c1|c2<<8|c3<<16|c4<<24)*0x9E3779B1u+c5*31+7,
      word*0x2F0B4C47u+1, c1|C<<8, (c1|c2<<8|C<<16), (c1|c2<<8|c3<<16)*0x85EBCA6Bu^C*0x1234567, word*0x3F0B4C47u+R*0x9E3779B1u, word*0x2F0B4C47u+prev*0x85EBCA6Bu+3 };
    for(int k=0;k<N;k++){u32 x=(all[ctxs[k]]+ctxs[k]*0x51ED27)*0x9E3779B1u; h[k]=x^x>>15;}
    int c=text[i]; int ws=(pos==0?0:pos==1?1:pos<4?2:c1==' '||c1=='-'?3:4);
    for(int b=len[c]-1;b>=0;b--){
      int nd=path[c][b],bit=pbit[c][b]; float dot=0; Slot*s[NMAX]; float*w=WW+(nd*8+ws)*(N+1); int seen=0;
      for(int k=0;k<N;k++){ u32 x=(h[k]+nd*0x2C1B3C6Du)*0x85EBCA6Bu; x^=x>>13; s[k]=tab[k]+(x&((1<<BITS)-1)); float p=(s[k]->p+0.5f)/65536; 
        float conf= s[k]->n==0?0: s[k]->n<3?0.6f+0.2f*s[k]->n : 1.0f; st[k]=logf(p/(1-p))*conf; dot+=w[k]*st[k]; }
      if(dot>12)dot=12;if(dot<-12)dot=-12; float p=1/(1+expf(-dot));
      // apm on order1
      float pos_=(dot<-7.9f?-7.9f:dot>7.9f?7.9f:dot)*2+16; int j=(int)pos_; float fr=pos_-j; float*a=apm[((c1*256+nd)&0x3ffff)]; float pa=a[j]*(1-fr)+a[j+1]*fr; float pf=(p+pa)/2; 
      a[j]+=(bit-a[j])*0.02f*(1-fr);a[j+1]+=(bit-a[j+1])*0.02f*fr;
      if(pf<1/4096.f)pf=1/4096.f; if(pf>4095/4096.f)pf=4095/4096.f;
      bits-=log2(bit?pf:1-pf); float err=(bit-p)*lr;
      for(int k=0;k<N;k++){ w[k]+=err*st[k]; int q=s[k]->n; float t=s[k]->p; t+=((bit?65535:0)-t)/(q+1.6f); if(t<64)t=64;if(t>65471)t=65471; s[k]->p=t; if(q<limit)s[k]->n++; }
    }
    if(c=='\n'){name++;word=prev=0;pos=0;} else { pos++; if(c==' '||c=='-'){prev=word;word=0;} else word=(word+c+1)*0x2F0B4C47u; }
  }
  printf("lr %.3f limit %d mask %x N %d: %.0f bytes, decisions %.1fM, %.2fs\n",lr,limit,mask,N,bits/8,dec/1e6,(double)(clock()-t0)/CLOCKS_PER_SEC);
}
