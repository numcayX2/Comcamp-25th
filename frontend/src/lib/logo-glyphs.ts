/**
 * ComCamp 25 logo as vector paths (traced polygons, evenodd).
 *
 * Source: the owner's logo image, traced with OpenCV (approxPolyDP ε 1.2) into
 * 16 closed polygons in a 1959 × 283 coordinate space. The pieces are grouped
 * into the 11 characters of "Comcamp 25th"; each character animates as one unit
 * (see `frontend/src/scripts/intro/mosaic-intro.ts`).
 *
 * The hero title renders one `<g>` per character, so this file is the single
 * copy of the path data — never duplicate it in a component or script.
 */

export interface LogoGlyph {
  /** Closed polygon path in logo units (M/L/Z only, absolute). */
  d: string;
}

export interface LogoChar {
  /** Character label, e.g. `C`, `o`, `2`, `h`. */
  name: string;
  /** Indices into `LOGO.glyphs` that make up this character. */
  glyphs: number[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  cx: number;
  cy: number;
}

export const LOGO: { w: number; h: number; glyphs: LogoGlyph[] } = {
  w: 1959,
  h: 283,
  glyphs: [
    { d: 'M4 154L48 198L292 198L258 157L76 157L73 154L152 74L82 75Z' },
    { d: 'M94 64L286 64L343 15L147 15Z' },
    { d: 'M294 166L321 198L421 198L459 166L463 144L432 144L430 152L414 166L382 166L377 184L375 181L373 166L340 166L328 152L329 144L298 144Z' },
    { d: 'M299 134L331 135L332 128L348 114L377 114L383 95L385 98L387 114L423 114L434 127L433 135L465 135L468 114L442 82L341 82L303 114Z' },
    { d: 'M382 107L374 134L347 139L374 146L377 172L384 147L386 145L414 139L387 134L385 130Z' },
    { d: 'M534 82L482 82L462 192L449 278L485 251L508 115L511 115L528 158L551 123Z' },
    { d: 'M595 82L561 127L537 165L570 165L609 114L610 117L596 198L627 198L642 114L629 82Z' },
    { d: 'M649 115L641 166L668 198L800 198L787 166L686 166L676 154L675 148L679 128L695 114L815 114L802 82L688 82Z' },
    { d: 'M809 197L845 198L901 123L905 120L927 174L925 176L877 176L854 198L973 198L927 82L890 82L892 87Z' },
    { d: 'M1002 82L982 198L1013 198L1027 117L1029 114L1033 120L1050 165L1090 165L1129 114L1129 123L1115 197L1147 198L1162 115L1149 82L1115 82L1076 133L1073 130L1054 82Z' },
    { d: 'M1148 238L1180 237L1197 141L1199 142L1211 172L1325 172L1335 114L1308 82L1175 82ZM1197 139L1202 114L1289 114L1301 128L1298 140Z' },
    { d: 'M1317 81L1339 108L1340 82Z' },
    { d: 'M1447 30L1406 73L1546 73L1553 75L1557 79L1556 89L1551 94L1543 96L1443 96L1427 99L1409 107L1395 120L1389 131L1385 146L1377 198L1554 198L1595 155L1435 155L1433 153L1436 140L1441 134L1447 132L1546 132L1566 128L1581 121L1595 109L1603 96L1608 77L1608 65L1604 53L1593 41L1583 36L1563 31Z' },
    { d: 'M1625 31L1608 132L1743 132L1749 136L1750 145L1744 153L1738 155L1627 155L1587 198L1740 197L1766 190L1774 186L1787 175L1795 163L1801 142L1800 123L1796 114L1790 107L1778 100L1763 96L1666 95L1665 90L1667 79L1670 73L1774 73L1814 30Z' },
    { d: 'M1834 55L1849 55L1855 18L1872 17L1884 4L1827 4L1815 17L1840 18Z' },
    { d: 'M1891 4L1882 55L1898 55L1902 35L1932 35L1933 38L1930 55L1945 55L1954 4L1939 4L1936 21L1934 23L1905 23L1904 16L1907 4Z' },
  ],
};

/** "Comcamp 25th" — 11 characters, each a group of glyph indices. */
export const LOGO_CHARS: LogoChar[] = [
  { name: 'C', glyphs: [0, 1], x0: 4, x1: 343, y0: 15, y1: 198, cx: 173.5, cy: 106.5 },
  { name: 'o', glyphs: [2, 3, 4], x0: 294, x1: 468, y0: 82, y1: 198, cx: 381, cy: 140 },
  { name: 'm', glyphs: [5, 6], x0: 449, x1: 642, y0: 82, y1: 278, cx: 545.5, cy: 180 },
  { name: 'c', glyphs: [7], x0: 641, x1: 815, y0: 82, y1: 198, cx: 728, cy: 140 },
  { name: 'a', glyphs: [8], x0: 809, x1: 973, y0: 82, y1: 198, cx: 891, cy: 140 },
  { name: 'm', glyphs: [9], x0: 982, x1: 1162, y0: 82, y1: 198, cx: 1072, cy: 140 },
  { name: 'p', glyphs: [10, 11], x0: 1148, x1: 1340, y0: 81, y1: 238, cx: 1244, cy: 159.5 },
  { name: '2', glyphs: [12], x0: 1377, x1: 1608, y0: 30, y1: 198, cx: 1492.5, cy: 114 },
  { name: '5', glyphs: [13], x0: 1587, x1: 1814, y0: 30, y1: 198, cx: 1700.5, cy: 114 },
  { name: 't', glyphs: [14], x0: 1815, x1: 1884, y0: 4, y1: 55, cx: 1849.5, cy: 29.5 },
  { name: 'h', glyphs: [15], x0: 1882, x1: 1954, y0: 4, y1: 55, cx: 1918, cy: 29.5 },
];
