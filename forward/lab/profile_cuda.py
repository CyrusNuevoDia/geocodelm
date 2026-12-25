"""python profile_cuda.py [key=value...]   ->   where an Nvidia GPU's time goes, by operation, over 60 real steps"""
import sys

from torch.profiler import ProfilerActivity, profile

import train as T

BASE = ["benchmark=1", "rerank_from=0", "coarse=0.35", "coarse_from=0", "minutes=2"]
T.main([*BASE, "steps=60", *sys.argv[1:]])
with profile(activities=[ProfilerActivity.CPU, ProfilerActivity.CUDA], record_shapes=True) as p:
    T.main([*BASE, "steps=60", *sys.argv[1:]])
print("SHAPES")
print(p.key_averages(group_by_input_shape=True).table(sort_by="self_cuda_time_total", row_limit=45, max_name_column_width=50, max_shapes_column_width=70))
print(p.key_averages().table(sort_by="self_cpu_time_total", row_limit=15, max_name_column_width=50))
