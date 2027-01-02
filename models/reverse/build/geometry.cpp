// Used only when cutting the 5 MB model into independently readable cells.
// Reuse the model's decoder, including its lazy scan of boundary crossings.
#include "../src/map.cpp"

extern "C" const u32* geometry() {
  for (int row = 0; row < UP; row++)
    if (!map.corners[row * ACROSS]) map.walk(row);
  static const u32 view[] = {
    u32(map.xs), u32(map.ys), u32(map.chains), u32(map.starts),
    u32(map.corners), u32(map.tangles), u32(map.runs), u32(loose.reach2)
  };
  return view;
}
