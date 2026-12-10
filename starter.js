import { newId, newPage } from "./db.js";

// A small single-line alphabet keeps the worked example editable with the erasers.
const GLYPHS = {
  A: "0,10 3,1 4,0 7,10;1.4,6 5.6,6", B: "0,10 0,0 4,0 6,1 6,3 4,5 0,5;4,5 6.5,6 7,8 5,10 0,10",
  C: "7,1 5,0 2,1 0,4 0,7 2,10 5,10 7,9", D: "0,10 0,0 3,0 6,2 7,5 6,8 3,10 0,10",
  E: "7,0 0,0 0,10 7,10;0,5 5,5", F: "7,0 0,0 0,10;0,5 5,5",
  G: "7,1 5,0 2,1 0,4 0,7 2,10 5,10 7,8 7,6 4,6", H: "0,0 0,10;7,0 7,10;0,5 7,5",
  I: "1,0 6,0;3.5,0 3.5,10;1,10 6,10", L: "0,0 0,10 7,10",
  M: "0,10 0,0 1,0 4,6 7,0 8,0 8,10", N: "0,10 0,0 1,0 7,10 7,0",
  O: "4,0 1.5,1 0,4 0,7 2,10 5,10 7,8 8,5 7,2 4,0",
  P: "0,10 0,0 4,0 7,2 7,4 4,6 0,6", Q: "4,0 1.5,1 0,4 0,7 2,10 5,10 7,8 8,5 7,2 4,0;4,7 8,11",
  R: "0,10 0,0 4,0 7,2 7,4 4,5 0,5;3,5 7,10",
  S: "7,1 5,0 2,0 0,2 1,4 6,6 7,8 5,10 2,10 0,9", T: "0,0 8,0;4,0 4,10",
  U: "0,0 0,7 1,9 3,10 5,10 7,8 7,0", W: "0,0 1,8 2,10 4,4 6,10 7,8 8,0",
  a: "5,4 3,3 1,4 0,7 1,9 3,9 5,7 5,4;5,4 5,8 6,10",
  b: "0,0 0,10;0,6 2,3 4,3.5 5,6 4,9 2,10 0,9",
  c: "5,4 3,3 1,4 0,6 1,9 3,10 5,9",
  d: "5,5 3,3 1,4 0,7 1,9 3,9 5,7;5,0 5,8 6,10",
  e: "0,6 5,6 4.5,4 3,3 1,4 0,6 1,9 3,10 5,9",
  f: "5,0 3,0 1,2 1,10;0,4 4,4",
  g: "5,5 3,3 1,4 0,7 1,9 3,9 5,7;5,4 5,11 4,13 2,14 0,13",
  h: "0,0 0,10;0,6 2,3 4,3 5,5 5,10",
  i: "1,4 1,8 2,10;1,1 1.1,1", j: "3,4 3,11 2,13 0,13;3,1 3.1,1",
  k: "0,0 0,10;5,3 0,7 5,10", l: "1,0 1,8 2,10",
  m: "0,4 0,10;0,6 2,3 3.5,4 4,6 4,10;4,6 6,3 7.5,4 8,6 8,10",
  n: "0,4 0,10;0,6 2,3 4,3 5,5 5,10",
  o: "3,3 1,4 0,6 1,9 3,10 5,9 6,6 5,4 3,3",
  p: "0,4 0,14;0,6 2,3 4,3 5,5 5,8 3,10 0,9",
  q: "5,5 3,3 1,4 0,7 1,9 3,9 5,7;5,4 5,14",
  r: "0,4 0,10;0,6 2,3.5 4,4", s: "5,4 3,3 1,4 1,6 4,7 5,8 4,10 1,10 0,9",
  t: "2,1 2,8 3,10 5,9;0,4 5,4", u: "0,4 0,8 1,10 3,10 5,7;5,4 5,10",
  v: "0,4 2,9 3,10 5,4", w: "0,4 1,9 2,10 4,5 6,10 7,9 8,4",
  x: "0,4 5,10;5,4 0,10", y: "0,4 1,8 2,10 4,8 5,4;5,5 4,11 3,13 1,14",
  z: "0,4 5,4 0,10 5,10",
  "0": "3,0 1,1 0,4 0,7 2,10 4,10 6,7 6,3 5,1 3,0",
  "1": "0,2 3,0 3,10;0,10 6,10", "2": "0,2 1,0 4,0 6,2 5,5 0,10 6,10",
  "(": "3,0 1,3 0,6 1,9 3,12", ")": "0,0 2,3 3,6 2,9 0,12",
  "/": "0,11 6,-1", ":": "1,4 1.1,4;1,9 1.1,9", ".": "1,10 1.1,10",
  "?": "0,2 2,0 5,0 6,2 5,4 3,6 3,7;3,10 3.1,10", "²": "0,1 1,-1 3,-1 4,1 0,5 4,5",
};

const BLUE = "#3159d8";
const RED = "#c23d59";
const GREEN = "#168563";

function drawExample(page) {
  function path(points, color = "ink", width = .57) {
    page.strokes.push({
      color, width,
      points: points.map(([x, y], index) => [x, y, [.67, .86, .77, .92][index % 4]]),
    });
  }
  function write(text, x, y, height, color = "ink", width = .58) {
    const scale = height / 10;
    for (const char of text) {
      const glyph = GLYPHS[char];
      if (!glyph) {
        x += height * .43;
        continue;
      }
      let right = 0;
      for (const line of glyph.split(";")) {
        path(line.split(" ").map(pair => {
          const [px, py] = pair.split(",").map(Number);
          right = Math.max(right, px);
          return [x + (px + (9 - py) * .11) * scale, y + py * scale];
        }), color, width);
      }
      x += (right + 2.45) * scale;
    }
  }
  function arrow(x, y, color) {
    path([[x, y], [x + 12, y], [x + 23, y - 1]], color);
    path([[x + 17, y - 5], [x + 23, y - 1], [x + 17, y + 4]], color);
  }
  return { path, write, arrow };
}

export function starterLibrary() {
  const folders = ["DSA", "Operating Systems", "DBMS", "Mathematics"].map(name => ({ id: newId(), name }));
  const pages = [newPage("dots"), newPage("dots"), newPage("ruled"), newPage("cornell")];
  const first = drawExample(pages[0]);
  first.write("DSA / UNIT 01", 70, 51, 13, BLUE, .51);
  first.write("Algorithm Analysis", 67, 89, 39, "ink", .92);
  first.path([[69, 144], [152, 143], [270, 144], [405, 141], [553, 144]], BLUE, .77);
  first.write("Time complexity", 70, 185, 23, BLUE, .7);
  first.write("How does the work grow with input n?", 70, 225, 16);
  first.write("O(1)", 72, 291, 22, GREEN, .72);
  first.arrow(210, 306, GREEN);
  first.write("Constant time", 252, 288, 20);
  first.write("Array access by index", 253, 320, 15, "#566583", .48);
  first.write("O(log n)", 71, 374, 22, BLUE, .72);
  first.arrow(210, 389, BLUE);
  first.write("Logarithmic time", 252, 371, 20);
  first.write("Binary search halves the range", 253, 403, 15, "#566583", .48);
  first.write("O(n)", 72, 457, 22, RED, .72);
  first.arrow(210, 472, RED);
  first.write("Linear time", 252, 454, 20);
  first.write("Walk through an array once", 253, 486, 15, "#566583", .48);
  first.path([[70, 547], [230, 546], [408, 548], [586, 547], [710, 548]], "#a1b1d1", .46);
  first.write("O(n²)", 72, 578, 22, RED, .72);
  first.arrow(210, 592, RED);
  first.write("Quadratic time", 252, 575, 20);
  first.write("Two nested passes over the input", 253, 608, 15, "#566583", .48);

  const second = drawExample(pages[1]);
  second.write("DSA / UNIT 01", 70, 51, 13, BLUE, .51);
  second.write("Space complexity", 69, 92, 37, "ink", .92);
  second.path([[70, 145], [187, 144], [345, 145], [493, 143]], BLUE, .77);
  second.write("Extra memory used as input grows", 70, 185, 20);
  second.write("O(1)", 72, 264, 22, GREEN, .72);
  second.arrow(210, 279, GREEN);
  second.write("A fixed number of variables", 252, 261, 19);
  second.write("O(n)", 72, 348, 22, BLUE, .72);
  second.arrow(210, 363, BLUE);
  second.write("Copying an input array", 252, 345, 19);

  const os = drawExample(pages[2]);
  os.write("Process Scheduling", 62, 91, 34, "ink", .92);
  os.write("FCFS", 62, 175, 20, BLUE);
  os.write("Run in order of arrival", 174, 175, 18);
  os.write("Round Robin", 62, 232, 20, BLUE);
  os.write("Give each process a time slice", 250, 232, 18);

  const sql = drawExample(pages[3]);
  sql.write("SQL Quick Reference", 216, 92, 30, "ink", .9);
  sql.write("WHERE", 36, 174, 16, BLUE);
  sql.write("Filter rows before grouping", 216, 174, 18);
  sql.write("HAVING", 36, 230, 16, GREEN);
  sql.write("Filter groups after grouping", 216, 230, 18);

  const now = Date.now();
  const notes = [
    { id: newId(), title: "Algorithm Analysis", folderId: folders[0].id, pageIds: [pages[0].id, pages[1].id], modified: now },
    { id: newId(), title: "Process Scheduling", folderId: folders[1].id, pageIds: [pages[2].id], modified: now - 86400000 },
    { id: newId(), title: "SQL Quick Reference", folderId: folders[2].id, pageIds: [pages[3].id], modified: now - 172800000 },
  ];
  return { folders, notes, pages };
}
