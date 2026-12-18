import assert from "node:assert/strict";
import test from "node:test";
import { applyNumFmt, cycleRefAt, dateSerial, displayValue, evaluate, formulaDeps, shiftFormula, shiftFormulaCells, shiftFormulaStructure, type GridRead } from "../src/formula.ts";
import { bookXlsx, defaultImportOptions, importBytes } from "../src/import.ts";
import {
  type Book,
  type GridDelta,
  type GridOp,
  ServerBook,
  applyBook,
  bookEqual,
  cellKey,
  emptyBook,
  transformGrid,
} from "../src/ot.ts";

function read(book: Book): GridRead {
  return {
    sheets: () => book.sheets.map((sheet) => sheet.name),
    raw: (name, r, c) => book.sheets.find((sheet) => sheet.name === name)?.cells[cellKey(r, c)]?.v || "",
    names: (name) => book.sheets.find((sheet) => sheet.name === name)?.names || [],
  };
}

function put(book: Book, sheet: string, r: number, c: number, v: string): Book {
  const id = book.sheets.find((item) => item.name === sheet)?.id || book.sheets[0].id;
  return applyBook(book, { ops: [{ t: "set", sheet: id, r, c, v }] });
}

test("formulas cover aggregates, lookup, conditions, and other sheets", () => {
  let book = emptyBook();
  book = put(book, "Sheet1", 0, 0, "1");
  book = put(book, "Sheet1", 1, 0, "2");
  book = put(book, "Sheet1", 2, 0, "3");
  book = put(book, "Sheet1", 0, 1, "apple");
  book = put(book, "Sheet1", 1, 1, "pear");
  book = put(book, "Sheet1", 0, 2, "10");
  book = put(book, "Sheet1", 1, 2, "20");
  book = applyBook(book, { ops: [{ t: "addsheet", sheet: "s2", name: "Sheet2" }] });
  book = put(book, "Sheet2", 0, 0, "5");
  const grid = read(book);
  const show = (raw: string) => displayValue(evaluate(grid, "Sheet1", raw));
  assert.equal(show("=SUM(A1:A3)"), "6");
  assert.equal(show("=AVERAGE(A1:A3)"), "2");
  assert.equal(show("=MIN(A1:A3)"), "1");
  assert.equal(show("=MAX(A1:A3)"), "3");
  assert.equal(show("=COUNT(A1:B2)"), "2");
  // Common Sheets functions (were #NAME?)
  assert.equal(show("=COUNTA(A1:B3)"), "5");
  assert.equal(show("=CONCATENATE(B1,\"s\")"), "apples");
  assert.equal(show("=UPPER(B1)"), "APPLE");
  assert.equal(show("=LOWER(\"AbC\")"), "abc");
  assert.equal(show("=TRIM(\"  a   b \")"), "a b");
  assert.equal(show("=ABS(-4)"), "4");
  assert.equal(show("=SQRT(16)"), "4");
  assert.equal(show("=SQRT(-1)"), "#NUM!");
  assert.equal(show("=INT(-2.5)"), "-3");
  assert.equal(show("=MOD(-7,3)"), "2");
  assert.equal(show("=MOD(1,0)"), "#DIV/0!");
  assert.equal(show("=POWER(2,10)"), "1024");
  assert.equal(show("=PRODUCT(A1:A3)"), "6");
  assert.equal(show("=MEDIAN(A1:A3,C1)"), "2.5");
  assert.equal(show("=NOT(A1>2)"), "TRUE");
  assert.equal(show("=2^3"), "8");
  // Date results display as dates without formatting the cell (Sheets)
  assert.equal(show("=DATE(2026,11,3)"), "2026-11-03");
  assert.equal(show("=DATE(2026,11,3)+1"), "2026-11-04");
  assert.equal(show("=DATE(2026,11,3)-DATE(2026,11,1)"), "2");
  assert.match(show("=TODAY()"), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(show("=NOW()"), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.match(show("=TODAY()*1"), /^\d+$/);
  assert.equal(show("=-2^2"), "4");
  assert.equal(show("=2*3^2"), "18");
  assert.equal(show("=50%"), "0.5");
  assert.equal(show("=C1*10%"), "1");
  assert.equal(show('=IF(A2>1,"yes","no")'), "yes");
  assert.equal(show('=CONCAT(B1," ",B2)'), "apple pear");
  assert.equal(show("=VLOOKUP(B2,B1:C2,2)"), "20");
  assert.equal(show("=A1+A2*3"), "7");
  assert.equal(show("=Sheet2!A1+1"), "6");
  assert.equal(show("=Sheet9!A1"), "#REF!");
  book = put(book, "Sheet1", 3, 0, "=A5");
  book = put(book, "Sheet1", 4, 0, "=A4");
  assert.equal(displayValue(evaluate(read(book), "Sheet1", "=A4")), "#CYCLE!");
});

test("lookup, text, dates, and logic functions", () => {
  let book = emptyBook();
  book = put(book, "Sheet1", 0, 0, "P2");
  book = put(book, "Sheet1", 1, 0, "North");
  book = put(book, "Sheet1", 2, 0, "South");
  book = put(book, "Sheet1", 0, 1, "10");
  book = put(book, "Sheet1", 1, 1, "3");
  book = put(book, "Sheet1", 2, 1, "8");
  book = applyBook(book, { ops: [{ t: "addsheet", sheet: "s2", name: "Products" }] });
  book = put(book, "Products", 0, 0, "P1");
  book = put(book, "Products", 1, 0, "P2");
  book = put(book, "Products", 0, 1, "9.99");
  book = put(book, "Products", 1, 1, "24.5");
  const grid = read(book);
  const show = (raw: string) => displayValue(evaluate(grid, "Sheet1", raw));
  assert.equal(show('=VLOOKUP("P2",Products!$A$1:$B$2,2,FALSE)'), "24.5");
  assert.equal(show('=INDEX(Products!B1:B2,MATCH("P2",Products!A1:A2,0))'), "24.5");
  assert.equal(show('=COUNTIF(A2:A3,"North")'), "1");
  assert.equal(show('=SUMIF(A2:A3,"North",B2:B3)'), "3");
  assert.equal(show("=ROUND(1.26,1)"), "1.3");
  assert.equal(show('=LEN("abc")'), "3");
  assert.equal(show('=LEFT("abcd",2)'), "ab");
  assert.equal(show('=RIGHT("abcd",2)'), "cd");
  assert.equal(show('=MID("abcd",2,2)'), "bc");
  assert.equal(show("=AND(1,0)"), "FALSE");
  assert.equal(show("=OR(0,1)"), "TRUE");
  assert.equal(show('=IFERROR(1/0,"no")'), "no");
  assert.equal(show("=IFERROR(2+2,0)"), "4");
  const today = Number(show("=TODAY()*1")); // the serial; plain =TODAY() now displays as a date
  assert.ok(today > 40000);
  assert.equal(displayValue(evaluate(grid, "Sheet1", "02134")), "02134");
  assert.equal(displayValue(evaluate(grid, "Sheet1", "'=1+1 formula-looking")), "=1+1 formula-looking");
});

test("grid function pack: aggregates, logic, rounding, text, dates, and lookup", () => {
  let book = emptyBook();
  const colA = ["1", "2", "3", "4"];
  const colB = ["x", "y", "x", "y"];
  colA.forEach((v, r) => {
    book = put(book, "Sheet1", r, 0, v);
  });
  colB.forEach((v, r) => {
    book = put(book, "Sheet1", r, 1, v);
  });
  book = put(book, "Sheet1", 5, 0, "a");
  book = put(book, "Sheet1", 5, 1, "b");
  book = put(book, "Sheet1", 6, 0, "10");
  book = put(book, "Sheet1", 6, 1, "20");
  const grid = read(book);
  const show = (raw: string) => displayValue(evaluate(grid, "Sheet1", raw));
  assert.equal(show('=SUMIFS(A1:A4,B1:B4,"x",A1:A4,">1")'), "3");
  assert.equal(show('=COUNTIFS(B1:B4,"y")'), "2");
  assert.equal(show('=AVERAGEIF(B1:B4,"x",A1:A4)'), "2");
  assert.equal(show('=AVERAGEIFS(A1:A4,B1:B4,"x")'), "2");
  assert.equal(show('=MAXIFS(A1:A4,B1:B4,"y")'), "4");
  assert.equal(show('=MINIFS(A1:A4,B1:B4,"y")'), "2");
  assert.equal(show('=COUNTIF(B1:B4,"x*")'), "2");
  assert.equal(show('=COUNTIF(B1:B4,"<>x")'), "2");
  assert.equal(show('=IFS(A1>3,"big",A1>0,"small")'), "small");
  assert.equal(show('=SWITCH(2,1,"a",2,"b","z")'), "b");
  assert.equal(show('=IFNA(MATCH(9,A1:A4,0),"none")'), "none");
  assert.equal(show("=ISBLANK(Z99)"), "TRUE");
  assert.equal(show("=XOR(TRUE,FALSE)"), "TRUE");
  assert.equal(show("=XOR(TRUE,TRUE)"), "FALSE");
  assert.equal(show("=ISNUMBER(A1)"), "TRUE");
  assert.equal(show("=ISTEXT(B1)"), "TRUE");
  assert.equal(show("=ISERROR(1/0)"), "TRUE");
  assert.equal(show("=ISNA(MATCH(9,A1:A4,0))"), "TRUE");
  assert.equal(show("=ISNA(1/0)"), "FALSE");
  assert.equal(show("=ROUNDUP(1.21,1)"), "1.3");
  assert.equal(show("=ROUNDDOWN(-1.29,1)"), "-1.2");
  assert.equal(show("=CEILING(7,5)"), "10");
  assert.equal(show("=FLOOR(7,5)"), "5");
  assert.equal(show("=TRUNC(-1.29,1)"), "-1.2");
  assert.equal(show('=PROPER("ann lee")'), "Ann Lee");
  assert.equal(show('=SUBSTITUTE("a-b-c","-","+")'), "a+b+c");
  assert.equal(show('=SUBSTITUTE("a-b-c","-","+",1)'), "a+b-c");
  assert.equal(show('=REPLACE("abcd",2,2,"XY")'), "aXYd");
  assert.equal(show('=FIND("b","abc")'), "2");
  assert.equal(show('=SEARCH("B","abc")'), "2");
  assert.equal(show('=VALUE("12")+1'), "13");
  assert.equal(show('=REPT("ab",3)'), "ababab");
  assert.equal(show('=EXACT("A","a")'), "FALSE");
  assert.equal(show('=EXACT("A","A")'), "TRUE");
  assert.equal(show('=TEXTJOIN(",",TRUE,A1:A3)'), "1,2,3");
  assert.equal(show("=YEAR(DATE(2026,12,17))"), "2026");
  assert.equal(show("=MONTH(DATE(2026,12,17))"), "12");
  assert.equal(show("=DAY(DATE(2026,12,17))"), "17");
  assert.equal(show("=WEEKDAY(DATE(2026,12,17))"), "5");
  assert.equal(show("=HOUR(0.5)"), "12");
  assert.equal(show("=MINUTE(0.5)"), "0");
  assert.equal(show("=SECOND(0.5)"), "0");
  assert.equal(show("=EDATE(DATE(2026,1,31),1)"), "2026-02-28");
  assert.equal(show("=EOMONTH(DATE(2026,2,10),0)"), "2026-02-28");
  assert.equal(show("=EOMONTH(DATE(2024,1,15),1)"), "2024-02-29");
  assert.equal(show('=XLOOKUP("y",B1:B4,A1:A4,"none")'), "2");
  assert.equal(show('=XLOOKUP("q",B1:B4,A1:A4,"none")'), "none");
  assert.equal(show('=HLOOKUP("b",A6:B7,2,FALSE)'), "20");
  assert.equal(show('=CHOOSE(2,"a","b")'), "b");
});

test("math and stats functions", () => {
  let book = emptyBook();
  ["1", "2", "3", "4"].forEach((v, r) => {
    book = put(book, "Sheet1", r, 0, v);
  });
  ["3", "4"].forEach((v, r) => {
    book = put(book, "Sheet1", r, 1, v);
  });
  book = put(book, "Sheet1", 2, 1, "x");
  const grid = read(book);
  const show = (raw: string) => displayValue(evaluate(grid, "Sheet1", raw));
  assert.equal(show("=SIGN(-4)"), "-1");
  assert.equal(show("=SIGN(0)"), "0");
  assert.equal(show("=SIGN(3)"), "1");
  assert.equal(show("=EXP(0)"), "1");
  assert.equal(show("=LN(1)"), "0");
  assert.equal(show("=LN(0)"), "#NUM!");
  assert.equal(show("=LOG(100)"), "2");
  assert.equal(show("=LOG(8,2)"), "3");
  assert.equal(show("=LOG(8,1)"), "#NUM!");
  assert.equal(show("=PI()"), "3.141593");
  assert.equal(show("=SUMSQ(1,2,3)"), "14");
  assert.equal(show("=SUMSQ(A1:A3)"), "14");
  assert.equal(show("=SUMPRODUCT(A1:A2,B1:B2)"), "11");
  assert.equal(show("=SUMPRODUCT(A1:A2,B1:B3)"), "#VALUE!");
  assert.equal(show("=COUNTBLANK(A1:A5)"), "1");
  assert.equal(show('=COUNTUNIQUE(1,1,2,"a")'), "3");
  assert.equal(show("=COUNTUNIQUE(A1:A4)"), "4");
  assert.equal(show("=STDEV(A1:A3)"), "1");
  assert.equal(show("=STDEVP(A1:A3)"), "0.816497");
  assert.equal(show("=VAR(A1:A3)"), "1");
  assert.equal(show("=VARP(A1:A3)"), "0.666667");
  assert.equal(show("=STDEV(A1)"), "#DIV/0!");
  assert.equal(show("=STDEV(A3:B3)"), "#DIV/0!");
  assert.equal(show("=LARGE(A1:A4,2)"), "3");
  assert.equal(show("=SMALL(A1:A4,1)"), "1");
  assert.equal(show("=LARGE(A1:A4,9)"), "#NUM!");
});

test("mode, rank, percentile, and quartile", () => {
  const show = (raw: string) => displayValue(evaluate(read(emptyBook()), "Sheet1", raw));
  assert.equal(show("=MODE(1,2,2,3)"), "2");
  assert.equal(show("=MODE(1,2,3)"), "#N/A");
  assert.equal(show("=MODE(2,2,1,1)"), "2");
  assert.equal(show("=MODE(1,1,2,2)"), "1");
  assert.equal(show("=RANK(3,A1)"), "#N/A");
  assert.equal(show("=PERCENTILE(1,2,3,4,0)"), "1");
  assert.equal(show("=PERCENTILE(1,2,3,4,1)"), "4");
  assert.equal(show("=PERCENTILE(1,2,3,4,0.5)"), "2.5");
  assert.equal(show("=PERCENTILE(1,2,3,4,0.25)"), "1.75");
  assert.equal(show("=PERCENTILE(1,3,2,4,0.3)"), "1.9");
  assert.equal(show("=PERCENTILE(1,2,-0.1)"), "#NUM!");
  assert.equal(show("=PERCENTILE(1,2,1.1)"), "#NUM!");
  assert.equal(show("=QUARTILE(1,2,3,4,0)"), "1");
  assert.equal(show("=QUARTILE(1,2,3,4,1)"), "1.75");
  assert.equal(show("=QUARTILE(1,2,3,4,1.9)"), "1.75");
  assert.equal(show("=QUARTILE(1,2,3,4,2)"), "2.5");
  assert.equal(show("=QUARTILE(1,2,3,4,4)"), "4");
  assert.equal(show("=QUARTILE(1,2,3,4,5)"), "#NUM!");
  let book = emptyBook();
  [7, 3.5, 3.5, 1].forEach((v, r) => {
    book = put(book, "Sheet1", r, 0, String(v));
  });
  const shown = (raw: string) => displayValue(evaluate(read(book), "Sheet1", raw));
  assert.equal(shown("=MODE(A1:A4)"), "3.5");
  assert.equal(shown("=RANK(7,A1:A4)"), "1");
  assert.equal(shown("=RANK(3.5,A1:A4)"), "2");
  assert.equal(shown("=RANK(1,A1:A4)"), "4");
  assert.equal(shown("=RANK(3.5,A1:A4,1)"), "2");
  assert.equal(shown("=RANK(9,A1:A4)"), "#N/A");
  assert.equal(shown("=PERCENTILE(A1:A4,0.5)"), "3.5");
});

test("text, regex, and date-value functions", () => {
  const show = (raw: string) => displayValue(evaluate(read(emptyBook()), "Sheet1", raw));
  assert.equal(show("=CHAR(65)"), "A");
  assert.equal(show("=CHAR(0)"), "#VALUE!");
  assert.equal(show('=CODE("A")'), "65");
  assert.equal(show('=CODE("")'), "#VALUE!");
  assert.equal(show("=ISLOGICAL(TRUE)"), "TRUE");
  assert.equal(show("=ISLOGICAL(1)"), "FALSE");
  assert.equal(show("=NA()"), "#N/A");
  assert.equal(show("=ISNA(NA())"), "TRUE");
  assert.equal(show('=REGEXMATCH("abc123","\\d+")'), "TRUE");
  assert.equal(show('=REGEXMATCH("abc","\\d+")'), "FALSE");
  assert.equal(show('=REGEXMATCH("abc","[")'), "#VALUE!");
  assert.equal(show('=REGEXEXTRACT("a-12-b","\\d+")'), "12");
  assert.equal(show('=REGEXEXTRACT("id 12","id (\\d+)")'), "12");
  assert.equal(show('=REGEXEXTRACT("abc","\\d+")'), "#N/A");
  assert.equal(show('=REGEXREPLACE("a1b2","\\d","#")'), "a#b#");
  assert.equal(show("=TIME(12,0,0)"), "0.5");
  assert.equal(show("=TIME(1,30,0)"), "0.0625");
  assert.equal(show("=TIME(-1,0,0)"), "#NUM!");
  assert.equal(show('=DATEVALUE("2026-12-17")'), "2026-12-17");
  assert.equal(show('=DATEVALUE("12/17/2026")'), "2026-12-17");
  assert.equal(show('=DATEVALUE("nope")'), "#VALUE!");
  assert.equal(show("=DAYS(DATE(2026,1,10),DATE(2026,1,1))"), "9");
});

test("JOIN keeps blanks and rejects a two-dimensional range", () => {
  const show = (raw: string) => displayValue(evaluate(read(emptyBook()), "Sheet1", raw));
  assert.equal(show('=JOIN(" / ","North","Blue","Large")'), "North / Blue / Large");
  assert.equal(show('=JOIN(",",1,2,3)'), "1,2,3");
  assert.equal(show('=JOIN("","a","b")'), "ab");
  assert.equal(show('=JOIN("-","North","","East")'), "North--East");
  assert.equal(show("=JOIN(\",\")"), "#VALUE!");
  assert.equal(show("=JOIN()"), "#VALUE!");
  let book = emptyBook();
  book = put(book, "Sheet1", 0, 0, "North");
  book = put(book, "Sheet1", 0, 2, "East");
  book = put(book, "Sheet1", 1, 0, "South");
  book = put(book, "Sheet1", 1, 2, "West");
  const grid = read(book);
  const shown = (raw: string) => displayValue(evaluate(grid, "Sheet1", raw));
  assert.equal(shown('=JOIN("-",A1:C1)'), "North--East");
  assert.equal(shown('=JOIN("-",A1:A2)'), "North-South");
  assert.equal(shown('=JOIN("-",A1:C2)'), "#VALUE!");
});

test("reference and lookup position functions", () => {
  let book = emptyBook();
  ["1", "2", "3", "4"].forEach((v, r) => {
    book = put(book, "Sheet1", r, 0, v);
  });
  ["a", "b", "c", "d"].forEach((v, r) => {
    book = put(book, "Sheet1", r, 1, v);
  });
  const grid = read(book);
  const show = (raw: string, at?: { r: number; c: number }) => displayValue(evaluate(grid, "Sheet1", raw, [], at));
  assert.equal(show("=ROW()", { r: 4, c: 1 }), "5");
  assert.equal(show("=COLUMN()", { r: 4, c: 1 }), "2");
  assert.equal(show("=ROW(C10)"), "10");
  assert.equal(show("=COLUMN(C10)"), "3");
  assert.equal(show("=ROWS(A1:A4)"), "4");
  assert.equal(show("=COLUMNS(A1:C2)"), "3");
  assert.equal(show("=ROWS(B2)"), "1");
  assert.equal(show("=LOOKUP(3,A1:A4)"), "3");
  assert.equal(show("=LOOKUP(2.5,A1:A4)"), "2");
  assert.equal(show("=LOOKUP(3,A1:A4,B1:B4)"), "c");
  assert.equal(show("=LOOKUP(9,A1:A4)"), "4");
  assert.equal(show('=XMATCH("b",B1:B4)'), "2");
  assert.equal(show('=XMATCH("z",B1:B4)'), "#N/A");
  assert.equal(show("=XMATCH(2.5,A1:A4,1)"), "2");
  assert.equal(show("=XMATCH(2.5,A1:A4,-1)"), "3");
});

test("OFFSET, INDIRECT, and ADDRESS", () => {
  let book = emptyBook();
  ["10", "20", "30"].forEach((v, r) => {
    book = put(book, "Sheet1", r, 0, v);
  });
  book = put(book, "Sheet1", 0, 1, "7");
  const show = (raw: string, at?: { r: number; c: number }) => displayValue(evaluate(read(book), "Sheet1", raw, [], at));
  assert.equal(show('=INDIRECT("B1")'), "7");
  assert.equal(show('=INDIRECT("A1:A3")'), "10");
  assert.equal(show('=SUM(INDIRECT("A1:A3"))'), "60");
  assert.equal(show('=INDIRECT("nope")'), "#REF!");
  assert.equal(show("=INDIRECT(B1)"), "#REF!");
  assert.equal(show('=INDIRECT("R2C1",FALSE)', { r: 0, c: 0 }), "20");
  assert.equal(show('=INDIRECT("R[1]C[0]",FALSE)', { r: 0, c: 0 }), "20");
  assert.equal(show("=OFFSET(A1,1,0)"), "20");
  assert.equal(show("=SUM(OFFSET(A1,0,0,3,1))"), "60");
  assert.equal(show("=OFFSET(A1,-1,0)"), "#REF!");
  assert.equal(show("=OFFSET(A1,0,0,0,1)"), "#REF!");
  assert.equal(show("=OFFSET(INDIRECT(\"A1\"),2,0)"), "30");
  assert.equal(show("=ADDRESS(2,3)"), "$C$2");
  assert.equal(show("=ADDRESS(2,3,2)"), "C$2");
  assert.equal(show("=ADDRESS(2,3,3)"), "$C2");
  assert.equal(show("=ADDRESS(2,3,4)"), "C2");
  assert.equal(show("=ADDRESS(2,3,1,FALSE)"), "R2C3");
  assert.equal(show("=ADDRESS(2,3,4,FALSE)"), "R[2]C[3]");
  assert.equal(show('=ADDRESS(1,1,1,TRUE,"My Sheet")'), "'My Sheet'!$A$1");
  assert.equal(show("=ADDRESS(0,1)"), "#VALUE!");
  assert.equal(show('=INDIRECT(ADDRESS(1,2))'), "7");
});

test("RAND stays fixed for one calculation and RANDBETWEEN stays in range", () => {
  const token = {};
  const grid: GridRead = { ...read(emptyBook()), token: () => token };
  const once = (raw: string) => evaluate(grid, "Sheet1", raw, [], { r: 0, c: 0 });
  const first = once("=RAND()");
  const second = once("=RAND()");
  assert.equal(first.t, "n");
  assert.equal(second.t, "n");
  if (first.t === "n" && second.t === "n") {
    assert.equal(first.n, second.n);
    assert.ok(first.n >= 0 && first.n < 1);
  }
  const other = evaluate({ ...read(emptyBook()), token: () => ({}) }, "Sheet1", "=RAND()", [], { r: 0, c: 0 });
  assert.equal(other.t, "n");
  const pair = once("=RAND()+RAND()");
  assert.equal(pair.t, "n");
  if (pair.t === "n") assert.ok(pair.n >= 0 && pair.n < 2);
  const show = (raw: string) => displayValue(evaluate(read(emptyBook()), "Sheet1", raw));
  assert.equal(show("=RANDBETWEEN(4,4)"), "4");
  assert.equal(show("=RANDBETWEEN(3,1)"), "#NUM!");
  assert.equal(show("=RANDBETWEEN(1)"), "#VALUE!");
  assert.equal(show('=HYPERLINK("https://example.com","Docs")'), "Docs");
  assert.equal(show('=HYPERLINK("https://example.com")'), "https://example.com");
  assert.equal(show('=HYPERLINK("")'), "#VALUE!");
  const linked = evaluate(read(emptyBook()), "Sheet1", '=HYPERLINK("https://example.com","Docs")');
  assert.equal(linked.t, "s");
  if (linked.t === "s") assert.equal(linked.link, "https://example.com");
  for (let i = 0; i < 20; i++) {
    const roll = evaluate(read(emptyBook()), "Sheet1", "=RANDBETWEEN(1,6)");
    assert.equal(roll.t, "n");
    if (roll.t === "n") assert.ok(roll.n >= 1 && roll.n <= 6 && Number.isInteger(roll.n));
  }
});

test("date difference and workday functions", () => {
  const show = (raw: string) => displayValue(evaluate(read(emptyBook()), "Sheet1", raw));
  assert.equal(show('=DATEDIF(DATE(2020,1,15),DATE(2023,4,10),"Y")'), "3");
  assert.equal(show('=DATEDIF(DATE(2020,1,15),DATE(2023,4,10),"M")'), "38");
  assert.equal(show('=DATEDIF(DATE(2020,1,15),DATE(2023,4,10),"YM")'), "2");
  assert.equal(show('=DATEDIF(DATE(2020,1,15),DATE(2023,4,10),"MD")'), "26");
  assert.equal(show('=DATEDIF(DATE(2026,1,10),DATE(2026,1,1),"D")'), "#NUM!");
  assert.equal(show("=WEEKNUM(DATE(2026,1,1))"), "1");
  assert.equal(show("=WEEKNUM(DATE(2026,1,4))"), "2");
  assert.equal(show("=WEEKNUM(DATE(2026,1,4),2)"), "1");
  assert.equal(show("=NETWORKDAYS(DATE(2026,1,2),DATE(2026,1,5))"), "2");
  assert.equal(show("=NETWORKDAYS(DATE(2026,1,5),DATE(2026,1,2))"), "-2");
  assert.equal(show("=WORKDAY(DATE(2026,1,2),1)"), "2026-01-05");
  assert.equal(show("=WORKDAY(DATE(2026,1,2),1,DATE(2026,1,5))"), "2026-01-06");
});

test("finance functions", () => {
  const show = (raw: string) => displayValue(evaluate(read(emptyBook()), "Sheet1", raw));
  assert.equal(show("=PMT(0.08/12,10,10000)"), "-1037.032089");
  assert.equal(show("=PMT(0.08/12,10,10000,0,1)"), "-1030.164327");
  assert.equal(show("=PMT(0,10,1000)"), "-100");
  assert.equal(show("=PMT(0.1,0,100)"), "#NUM!");
  assert.equal(show("=PMT(-1,10,100)"), "#NUM!");
  assert.equal(show("=PMT(0.1,10,100,0,2)"), "#NUM!");
  assert.equal(show("=PMT(0.1,10)"), "#VALUE!");
  assert.equal(show("=FV(0.06/12,10,-200,-500,1)"), "2581.403374");
  assert.equal(show("=PV(0.08/12,240,500)"), "-59777.145851");
  assert.equal(show("=NPV(0.1,-10000,3000,4200,6800)"), "1188.443412");
  assert.equal(show("=NPV(-1,100)"), "#NUM!");
  assert.equal(show("=NPV(0.1)"), "#NUM!");
  assert.equal(show("=RATE(48,-200,8000)"), "0.007701");
  assert.equal(show("=RATE(10,-100,1000)"), "0");
  assert.equal(show("=RATE(0,-100,1000)"), "#NUM!");
  assert.equal(show("=IRR(-100)"), "#NUM!");
  let book = emptyBook();
  [-70000, 12000, 15000, 18000, 21000, 26000].forEach((v, r) => {
    book = put(book, "Sheet1", r, 0, String(v));
  });
  const grid = read(book);
  const shown = (raw: string) => displayValue(evaluate(grid, "Sheet1", raw));
  assert.equal(shown("=IRR(A1:A5)"), "-0.021245");
  assert.equal(shown("=IRR(A1:A6)"), "0.086631");
  assert.equal(shown("=IRR(A2:A6)"), "#NUM!");
  assert.equal(shown("=NPV(0.1,A2:A6)+A1"), "-2683.311498");
  const rate = evaluate(grid, "Sheet1", "=RATE(48,-200,8000)");
  assert.equal(rate.t, "n");
  if (rate.t === "n") {
    const payment = evaluate(read(emptyBook()), "Sheet1", `=PMT(${rate.n},48,8000)`);
    assert.equal(payment.t, "n");
    if (payment.t === "n") assert.ok(Math.abs(payment.n + 200) < 1e-6);
  }
});

test("new function names round-trip through xlsx", () => {
  let book = emptyBook();
  const formulas = [
    '=SUMIFS(A1:A4,B1:B4,"x",A1:A4,">1")',
    '=COUNTIFS(B1:B4,"y")',
    '=AVERAGEIF(B1:B4,"x",A1:A4)',
    '=AVERAGEIFS(A1:A4,B1:B4,"x")',
    '=MAXIFS(A1:A4,B1:B4,"y")',
    '=MINIFS(A1:A4,B1:B4,"y")',
    '=IFS(A1>3,"big",A1>0,"small")',
    '=SWITCH(2,1,"a",2,"b","z")',
    '=IFNA(MATCH(9,A1:A4,0),"none")',
    "=XOR(1,0)",
    "=ISBLANK(Z99)",
    "=ISNUMBER(A1)",
    "=ISTEXT(B1)",
    "=ISERROR(1/0)",
    "=ISNA(1)",
    "=ROUNDUP(1.21,1)",
    "=ROUNDDOWN(-1.29,1)",
    "=CEILING(7,5)",
    "=FLOOR(7,5)",
    "=TRUNC(1.9)",
    '=PROPER("ann lee")',
    '=SUBSTITUTE("a-b-c","-","+")',
    '=REPLACE("abcd",2,2,"X")',
    '=FIND("b","abc")',
    '=SEARCH("B","abc")',
    '=VALUE("12")',
    '=REPT("ab",2)',
    '=EXACT("A","a")',
    '=TEXTJOIN(",",TRUE,A1:A3)',
    "=YEAR(DATE(2026,12,17))",
    "=MONTH(DATE(2026,12,17))",
    "=DAY(DATE(2026,12,17))",
    "=WEEKDAY(DATE(2026,12,17))",
    "=HOUR(NOW())",
    "=MINUTE(NOW())",
    "=SECOND(NOW())",
    "=EDATE(DATE(2026,1,31),1)",
    "=EOMONTH(DATE(2026,2,10),0)",
    '=XLOOKUP("y",B1:B4,A1:A4,"none")',
    '=HLOOKUP("a",A1:C2,2,FALSE)',
    '=CHOOSE(2,"a","b")',
    "=PMT(0.08/12,10,10000)",
    "=FV(0.06/12,10,-200,-500,1)",
    "=PV(0.08/12,240,500)",
    "=NPV(0.1,A1:A4)",
    "=IRR(A1:A5)",
    "=RATE(48,-200,8000)",
    '=JOIN(",",A1:A3)',
    "=MODE(A1:A4)",
    "=RANK(A1,A1:A4,1)",
    "=PERCENTILE(A1:A4,0.25)",
    "=QUARTILE(A1:A4,3)",
    '=INDIRECT("A1")',
    "=OFFSET(A1,1,0)",
    "=ADDRESS(1,1)",
    "=RAND()",
    "=RANDBETWEEN(1,6)",
    '=HYPERLINK("https://example.com","Docs")',
  ];
  formulas.forEach((v, i) => {
    book = put(book, "Sheet1", i, 2, v);
  });
  const again = importBytes("pack.xlsx", bookXlsx(book), defaultImportOptions(), ["s1"]);
  formulas.forEach((v, i) => {
    assert.equal(again.sheets[0].cells[cellKey(i, 2)]?.v, v, v);
  });
});

test("a bulk load converges with a concurrent edit", () => {
  const base = emptyBook();
  const loaded = applyBook(base, {
    ops: [{
      t: "load",
      mode: "replace",
      sheet: "s1",
      book: {
        charts: [],
        sheets: [{ ...base.sheets[0], cells: { "0,0": { v: "from-load" }, "1,0": { v: "keep" } }, rows: 2, cols: 1 }],
      },
    }],
  });
  assert.equal(loaded.sheets[0].cells["0,0"].v, "from-load");
  const load = {
    ops: [{
      t: "load",
      mode: "replace",
      sheet: "s1",
      book: {
        charts: [],
        sheets: [{ ...base.sheets[0], cells: { "0,0": { v: "from-load" }, "1,0": { v: "keep" } }, rows: 2, cols: 1 }],
      },
    }],
  };
  const edit = { ops: [{ t: "set" as const, sheet: "s1", r: 0, c: 0, v: "from-edit" }] };
  const left = applyBook(applyBook(base, load), transformGrid(edit, load, true));
  const right = applyBook(applyBook(base, edit), transformGrid(load, edit, false));
  assert.equal(bookEqual(left, right), true);
  assert.equal(left.sheets[0].cells["0,0"].v, "from-edit");
  assert.equal(left.sheets[0].cells["1,0"].v, "keep");
});

test("fill shifts relative refs and keeps absolute ones", () => {
  assert.equal(shiftFormula("=B1+1", 1, 0), "=B2+1");
  assert.equal(shiftFormula("=$B$1+C1", 2, 1), "=$B$1+D3");
  assert.equal(shiftFormulaStructure("=A2", "Sheet1", "row", 1, 1, false), "=A3");
  assert.equal(shiftFormulaStructure("=A1", "Sheet1", "row", 1, 1, false), "=A1");
  assert.equal(shiftFormulaStructure("=Sheet2!A2", "Sheet1", "row", 1, 1, false), "=Sheet2!A2");
  assert.equal(shiftFormulaStructure("=A2", "Sheet1", "row", 1, 1, true), "=#REF!");
  const b1 = { r1: 0, c1: 1, r2: 0, c2: 1 };
  assert.equal(shiftFormulaCells("=C1", "Sheet1", b1, "left"), "=B1");
  assert.equal(shiftFormulaCells("=B1", "Sheet1", b1, "left"), "=#REF!");
  assert.equal(shiftFormulaCells("=A1", "Sheet1", { r1: 0, c1: 0, r2: 0, c2: 0 }, "right"), "=B1");
  assert.equal(shiftFormulaCells("=A3", "Sheet1", { r1: 1, c1: 0, r2: 1, c2: 0 }, "up"), "=A2");
  const deps = formulaDeps("=SUM(Sheet2!A1:A2)+B1");
  assert.equal(deps.length, 3);
  assert.equal(deps[0].sheet, "Sheet2");
  assert.equal(deps[2].c, 1);
});

function ri(rng: () => number, lo: number, hi: number): number {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomOp(book: Book, rng: () => number): GridOp {
  const sheet = book.sheets[Math.floor(rng() * book.sheets.length)];
  const roll = rng();
  if (roll < 0.55) {
    const op: GridOp = { t: "set", sheet: sheet.id, r: ri(rng, 0, 5), c: ri(rng, 0, 4), v: rng() < 0.2 ? "=" + "A1" : String(ri(rng, 0, 9)) };
    if (rng() < 0.3) op.style = { b: rng() < 0.5, format: rng() < 0.5 ? "number" : "general" };
    return op;
  }
  if (roll < 0.7) return { t: rng() < 0.5 ? "insrow" : "inscol", sheet: sheet.id, index: ri(rng, 0, 4), n: ri(rng, 1, 2) };
  if (roll < 0.85) return { t: rng() < 0.5 ? "delrow" : "delcol", sheet: sheet.id, index: ri(rng, 0, 4), n: 1 };
  if (roll < 0.93) return { t: "resize", sheet: sheet.id, axis: rng() < 0.5 ? "row" : "col", index: ri(rng, 0, 4), size: ri(rng, 24, 80) };
  return { t: "freeze", sheet: sheet.id, rows: ri(rng, 0, 2), cols: ri(rng, 0, 2) };
}

test("concurrent grid ops converge and the server tie-break matches", () => {
  const rng = mulberry32(7);
  for (let i = 0; i < 400; i++) {
    let book = emptyBook();
    for (let k = 0; k < 4; k++) book = applyBook(book, { ops: [randomOp(book, rng)] });
    const a: GridDelta = { ops: [randomOp(book, rng), randomOp(book, rng)] };
    const b: GridDelta = { ops: [randomOp(book, rng)] };
    const left = applyBook(applyBook(book, a), transformGrid(b, a, false));
    const right = applyBook(applyBook(book, b), transformGrid(a, b, true));
    assert.equal(bookEqual(left, right), true, "pair " + i);
  }
  const serverA = new ServerBook();
  const serverB = new ServerBook();
  const rand = mulberry32(99);
  let revA = 0;
  let revB = 0;
  for (let i = 0; i < 80; i++) {
    const sid = i % 2 === 0 ? "a" : "b";
    const base = sid === "a" ? revA : revB;
    const book = sid === "a" ? serverA.book : serverB.book;
    const delta = { ops: [randomOp(book, rand)] };
    const result = (sid === "a" ? serverA : serverB).submit(sid, i, base, delta);
    if (result.delta) {
      const other = sid === "a" ? serverB : serverA;
      other.submit(sid, i, sid === "a" ? revB : revA, result.delta);
    }
    revA = serverA.rev;
    revB = serverB.rev;
    assert.equal(bookEqual(serverA.book, serverB.book), true, "server " + i);
  }
});

test("F4 cycles the reference at the caret", () => {
  const at = (formula: string, caret = formula.length) => cycleRefAt(formula, caret);
  assert.deepEqual(at("=A1"), { text: "=$A$1", caret: 5 });
  assert.deepEqual(at("=$A$1"), { text: "=A$1", caret: 4 });
  assert.deepEqual(at("=A$1"), { text: "=$A1", caret: 4 });
  assert.deepEqual(at("=$A1"), { text: "=A1", caret: 3 });
  assert.deepEqual(at("=SUM(A1)", 7), { text: "=SUM($A$1)", caret: 9 });
  assert.deepEqual(at("=Sheet2!B2"), { text: "=Sheet2!$B$2", caret: 12 });
  assert.deepEqual(at("='My Sheet'!A1"), { text: "='My Sheet'!$A$1", caret: 16 });
  assert.equal(at("=A1+B2", 3)?.text, "=$A$1+B2");
  assert.equal(at("hello"), null);
});

test("scientific, accounting, financial, time, date time, and duration formats", () => {
  const n = (value: number) => ({ t: "n" as const, n: value });
  assert.equal(displayValue(n(1234), "scientific"), "1.23E+03");
  assert.equal(displayValue(n(-0.00123), "scientific"), "-1.23E-03");
  assert.equal(displayValue(n(0), "scientific"), "0.00E+00");
  assert.equal(displayValue(n(1234.5), "accounting"), "$ 1,234.50");
  assert.equal(displayValue(n(-1234.5), "accounting"), "$ (1,234.50)");
  assert.equal(displayValue(n(0), "accounting"), "$ -");
  assert.equal(displayValue(n(1234.5), "financial"), "$1,234.50");
  assert.equal(displayValue(n(-1234.5), "financial"), "($1,234.50)");
  assert.equal(displayValue(n(0), "financial"), "$0.00");
  assert.equal(displayValue(n(0.5), "time"), "12:00:00");
  assert.equal(displayValue(n(dateSerial(2026, 1, 15, 13, 5)), "datetime"), "2026-01-15 13:05");
  assert.equal(displayValue(n(1.5), "duration"), "36:00:00");
  assert.equal(displayValue(n(-0.25), "duration"), "-6:00:00");
  assert.equal(displayValue(n(1234.5), "custom", "#,##0.00"), "1,234.50");
  assert.equal(applyNumFmt(1234.5, "€#,##0.00"), "€1,234.50");
  assert.equal(applyNumFmt(-1234.5, "#,##0.00;(#,##0.00)"), "(1,234.50)");
  assert.equal(applyNumFmt(0.5, "0%"), "50%");
  assert.equal(applyNumFmt(dateSerial(2026, 1, 5), "dd/mm/yyyy"), "05/01/2026");
  assert.equal(applyNumFmt(0.5, "hh:mm"), "12:00");
});

test("a hidden row moves down when a row is inserted above it", () => {
  let book = emptyBook();
  const id = book.sheets[0].id;
  book = applyBook(book, { ops: [{ t: "hide", sheet: id, hideRows: [2], hideCols: [1] }] });
  book = applyBook(book, { ops: [{ t: "insrow", sheet: id, index: 0, n: 1 }] });
  assert.deepEqual(book.sheets[0].hideR, [3]);
  assert.deepEqual(book.sheets[0].hideC, [1]);
  book = applyBook(book, { ops: [{ t: "delcol", sheet: id, index: 0, n: 1 }] });
  assert.deepEqual(book.sheets[0].hideC, [0]);
});

test("a named range sums, a one-cell name returns the cell, and a row insert moves it", () => {
  let book = emptyBook();
  const id = book.sheets[0].id;
  book = put(book, "Sheet1", 0, 0, "2");
  book = put(book, "Sheet1", 1, 0, "3");
  book = applyBook(book, { ops: [{ t: "names", sheet: id, names: [{ name: "Total", r1: 0, c1: 0, r2: 1, c2: 0 }, { name: "Price", r1: 0, c1: 0, r2: 0, c2: 0 }] }] });
  const show = (current: Book, raw: string) => displayValue(evaluate(read(current), "Sheet1", raw));
  assert.equal(show(book, "=SUM(Total)"), "5");
  assert.equal(show(book, "=Price"), "2");
  assert.equal(show(book, "=Missing"), "#NAME?");
  book = applyBook(book, { ops: [{ t: "insrow", sheet: id, index: 0, n: 1 }] });
  assert.equal(show(book, "=SUM(Total)"), "5");
  assert.equal(show(book, "=Price"), "2");
});

test("a sheet tab color is last-writer and clears", () => {
  const book = emptyBook();
  const id = book.sheets[0].id;
  const green: GridDelta = { ops: [{ t: "sheetcolor", sheet: id, color: "#188038" }] };
  const blue: GridDelta = { ops: [{ t: "sheetcolor", sheet: id, color: "#1a73e8" }] };
  const left = applyBook(applyBook(book, green), transformGrid(blue, green, false));
  const right = applyBook(applyBook(book, blue), transformGrid(green, blue, true));
  assert.equal(bookEqual(left, right), true);
  assert.equal(left.sheets[0].color, "#188038");
  const cleared = applyBook(left, { ops: [{ t: "sheetcolor", sheet: id, color: "red" }] });
  assert.equal(cleared.sheets[0].color, undefined);
});

test("IMAGE accepts a picture URL and Sheets fit modes", () => {
  const book = emptyBook();
  const ok = evaluate(read(book), "Sheet1", '=IMAGE("https://example.com/a.png")');
  assert.deepEqual(ok, { t: "s", s: "https://example.com/a.png", image: "https://example.com/a.png", imageMode: 1 });
  const sized = evaluate(read(book), "Sheet1", '=IMAGE("data:image/png;base64,aaaa",4,20,30)');
  assert.equal(sized.t, "s");
  if (sized.t === "s") {
    assert.equal(sized.imageMode, 4);
    assert.equal(sized.imageH, 20);
    assert.equal(sized.imageW, 30);
  }
  assert.equal(displayValue(evaluate(read(book), "Sheet1", '=IMAGE("notaurl")')), "#VALUE!");
  assert.equal(displayValue(evaluate(read(book), "Sheet1", '=IMAGE("https://example.com/a.png",5)')), "#VALUE!");
});

test("SPARKLINE keeps range order and can draw bars", () => {
  let book = emptyBook();
  book = put(book, "Sheet1", 0, 0, "1");
  book = put(book, "Sheet1", 1, 0, "4");
  book = put(book, "Sheet1", 2, 0, "2");
  const line = evaluate(read(book), "Sheet1", "=SPARKLINE(A1:A3)");
  assert.deepEqual(line, { t: "s", s: "1, 4, 2", spark: [1, 4, 2], sparkKind: "line" });
  const bar = evaluate(read(book), "Sheet1", '=SPARKLINE(A1:A3,"column")');
  assert.equal(bar.t, "s");
  if (bar.t === "s") assert.equal(bar.sparkKind, "bar");
  assert.equal(displayValue(evaluate(read(book), "Sheet1", "=SPARKLINE(B1:B3)")), "#N/A");
  assert.equal(displayValue(evaluate(read(book), "Sheet1", '=SPARKLINE(A1:A3,"pie")')), "#VALUE!");
});

test("moving a sheet reorders the tabs and still converges with a delete", () => {
  let book = emptyBook();
  const first = book.sheets[0].id;
  book = applyBook(book, { ops: [{ t: "addsheet", sheet: "s2", name: "Sheet2" }, { t: "addsheet", sheet: "s3", name: "Sheet3" }] });
  const move: GridDelta = { ops: [{ t: "movesheet", sheet: "s3", order: ["s3", first, "s2"] }] };
  const del: GridDelta = { ops: [{ t: "delsheet", sheet: "s2" }] };
  const left = applyBook(applyBook(book, move), transformGrid(del, move, false));
  const right = applyBook(applyBook(book, del), transformGrid(move, del, true));
  assert.deepEqual(left.sheets.map((sheet) => sheet.id), ["s3", first]);
  assert.equal(bookEqual(left, right), true);
  const added = applyBook(book, { ops: [{ t: "addsheet", sheet: "s4", name: "Sheet4" }] });
  const moved = applyBook(book, move);
  const withAdd = applyBook(moved, transformGrid({ ops: [{ t: "addsheet", sheet: "s4", name: "Sheet4" }] }, move, false));
  const withMove = applyBook(added, transformGrid(move, { ops: [{ t: "addsheet", sheet: "s4", name: "Sheet4" }] }, true));
  assert.deepEqual(withAdd.sheets.map((sheet) => sheet.id), ["s3", first, "s2", "s4"]);
  assert.equal(bookEqual(withAdd, withMove), true);
});

test("a sheet can hide unless it is the last visible one", () => {
  let book = emptyBook();
  const first = book.sheets[0].id;
  book = applyBook(book, { ops: [{ t: "addsheet", sheet: "s2", name: "Sheet2" }] });
  book = put(book, "Sheet2", 0, 0, "away");
  book = applyBook(book, { ops: [{ t: "hidesheet", sheet: "s2", hidden: true }] });
  assert.equal(book.sheets.find((sheet) => sheet.id === "s2")?.hidden, true);
  assert.equal(book.sheets.find((sheet) => sheet.id === "s2")?.cells[cellKey(0, 0)]?.v, "away");
  book = applyBook(book, { ops: [{ t: "hidesheet", sheet: first, hidden: true }] });
  assert.equal(book.sheets.find((sheet) => sheet.id === first)?.hidden, undefined);
  book = applyBook(book, { ops: [{ t: "hidesheet", sheet: "s2", hidden: false }] });
  assert.equal(book.sheets.find((sheet) => sheet.id === "s2")?.hidden, undefined);
});
