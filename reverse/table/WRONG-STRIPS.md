# Wrong strips in every reverse table, found 14:40 by the coordinator

`cloud/try/streaks.ts <dist folder>` finds strips 0.2 degrees thick (one row of `CELL`) and often tens of degrees long whose country is wrong. Seen at 14:41: 21 strips at 1 MB, 24 at 2 MB, 35 at 5 MB, 46 at 10 MB (0.48% of the map). For example, at 2 MB everything from 126 to 180 degrees east at latitude 9.4 to 9.6 is the Philippines, and at 46.2 to 46.4 Washington state is sea from 123.1 to 119.9 west.

`Map::build` carries a label along each row of cells, and it goes wrong in two ways:

1. **Ties.** The row's line, y = by, passes exactly through a border's vertex. Where a valley touches the line both segments cross at the same x, and `x > side_best` keeps whichever is listed first. Vertices are whole units, so a line at by - 0.5 can't touch one: use `floor_y = by - 0.5` in `find`, and `y * CELL - 0.5` for the corner. Queries have the same tie at px, so add 1.0 / 1024 to x in `at`. Tried on the 2 MB file: 24 strips become 16, the headline goes from 98.9 to 99.0, and town by population from 97.3 to 97.6.
2. **Borders that cross each other after simplifying** (fjords). The last border met isn't always the innermost. Along a row, count labels instead: +1 for the label entered and -1 for the one left at every crossing, starting with sea at 1. The label with a positive count is the right one in any order. Written for the old segment lists in `page/reverse.sh` (`recount`), not yet compiled or tested.

`towns.code` uses the reader to guess each town's region while packing, so a changed reader can't open an old `map.bin`. Either pack again, or open the old way and recount afterwards, as `page/reverse.sh` does.

Done means `streaks.ts` prints 0 at all four sizes, and `bench/reverse.ts` is no worse.
