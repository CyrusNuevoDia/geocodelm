#pragma once
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>
template <class T> std::vector<T> load(std::string path) {
  FILE *f = fopen(path.c_str(), "rb");
  if (!f) { perror(path.c_str()); exit(1); }
  fseek(f, 0, SEEK_END);
  std::vector<T> out(ftell(f) / sizeof(T));
  rewind(f);
  fread(out.data(), sizeof(T), out.size(), f);
  fclose(f);
  return out;
}
template <class T> void save(std::string path, const std::vector<T> &v) {
  FILE *f = fopen(path.c_str(), "wb");
  fwrite(v.data(), sizeof(T), v.size(), f);
  fclose(f);
}
