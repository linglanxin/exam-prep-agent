export type ExamFields = Partial<Record<"title" | "date" | "time" | "location" | "seat" | "name" | "note" | "end_at", string>>;

// Deliberately self-contained: the same function runs in an unprivileged frame or an inert fragment.
export function examRows(root: ParentNode | null, matrix?: string[][], keepIncomplete = false): ExamFields[] {
  const result: ExamFields[] = [];
  type Key = keyof ExamFields;
  const fields: Record<string, Key> = {
    kcmc: "title",
    kssj: "time",
    ksrq: "date",
    cdmc: "location",
    jsmc: "location",
    zwh: "seat",
    ksmc: "name",
    bz: "note",
  };
  function identify(label: string): Key | undefined {
    const text = label.trim().toLowerCase().replace(/\s+/g, "");
    if (/课程名称|科目名称|考试科目|^课程$|^科目$|^课程名$|^course(name|title)?$|^subject$|^title$/.test(text))
      return "title";
    if (/考试名称|^考试名$|^exam(name)?$/.test(text)) return "name";
    if (/时间|时段|time|^start$/.test(text)) return "time";
    if (/日期|^年月日$|date/.test(text)) return "date";
    if (/座位|座号|seat/.test(text)) return "seat";
    if (/考场|教室|地点|场地|location|venue|room/.test(text)) return "location";
    if (/备注|^notes?$|remark/.test(text)) return "note";
  }
  function add(keys: (Key | undefined)[], values: string[]) {
    const row: ExamFields = {};
    keys.forEach((key, i) => {
      const value = values[i]?.trim();
      if (key && value && !row[key]) row[key] = value.slice(0, 500);
    });
    if (((row.title || row.name) && (row.date || row.time)) || (keepIncomplete && Object.keys(row).length > 0)) result.push(row);
    if (result.length > 500) throw Error("一次最多导入 500 条考试");
  }
  function valid(keys: (Key | undefined)[]) {
    return (keys.includes("title") || keys.includes("name")) && (keys.includes("time") || keys.includes("date"));
  }
  if (matrix) {
    let keys: (Key | undefined)[] = [];
    for (const row of matrix) {
      const labels = row.map(identify);
      if (!keys.length && valid(labels)) keys = labels;
      else if (keys.length) add(keys, row);
    }
  }
  if (!root) return result;
  const value = (cell: HTMLTableCellElement) => cell.textContent?.trim() || cell.title.trim();
  const suffix = (cell: HTMLTableCellElement) => {
    const field = (cell.getAttribute("aria-describedby") || cell.id).toLowerCase().split("_").pop()!;
    return Object.prototype.hasOwnProperty.call(fields, field) ? fields[field] : undefined;
  };
  for (const table of Array.from(root.querySelectorAll("table"))) {
    if (table.matches(".ui-jqgrid-htable")) continue;
    let keys: (Key | undefined)[] = [];
    if (table.matches(".ui-jqgrid-btable,#tabGrid")) {
      const grid = table.closest(".ui-jqgrid-view") || table.closest(".ui-jqgrid");
      const header =
        grid?.querySelector<HTMLTableElement>(".ui-jqgrid-htable") ||
        table.closest(".ui-jqgrid")?.querySelector<HTMLTableElement>(".ui-jqgrid-htable");
      if (header)
        for (const tr of Array.from(header.rows)) {
          const labels = Array.from(tr.cells, (cell) => suffix(cell) || identify(value(cell)));
          if (valid(labels)) keys = labels;
        }
    }
    for (const tr of Array.from(table.rows)) {
      if (tr.matches(".jqgfirstrow,[hidden]") || tr.style.display === "none") continue;
      const cells = Array.from(tr.cells);
      if (cells.some((cell) => cell.querySelector("table"))) continue;
      const labels = cells.map((cell) => identify(value(cell)));
      if (valid(labels) && (!keys.length || tr.querySelector("th"))) {
        keys = labels;
        continue;
      }
      const mapped = cells.map((cell, i) =>
        cell.querySelector('input[type="checkbox"]') && !value(cell) ? undefined : suffix(cell) || keys[i],
      );
      if (valid(mapped))
        add(
          mapped,
          cells.map((cell, i) => (mapped[i] ? value(cell) : "")),
        );
    }
  }
  return result;
}

const pad = (value: number) => String(value).padStart(2, "0");
export function localMinute(date: Date) {
  return (
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate()) +
    "T" +
    pad(date.getHours()) +
    ":" +
    pad(date.getMinutes())
  );
}

// Validate in the main process before discarding the login, and again for offline previews.
export function examStart(row: ExamFields) {
  const title = (row.title || row.name || "").trim();
  const text = [row.date, row.time].join(" ").normalize("NFKC");
  const date = text.match(/(\d{4})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})日?/);
  if (!title || !date) return null;
  // Only a clock at the start of the time segment may be the opening time.
  // Searching for the first plausible clock silently turns a damaged start into the end.
  const raw = text.slice(date.index! + date[0].length).trim();
  const match = raw.match(/^\(?\s*(\d{1,2})\s*:\s*(\d{2})(?::\d{2})?(?:\s*[-~至—–.]\s*(\d{1,2})\s*:\s*(\d{2})(?::\d{2})?)?\s*\)?$/);
  if (!match) return null;
  const times = [match[1].padStart(2,"0")+":"+match[2]];
  if (match[3]) {
    const end = match[3].padStart(2,"0")+":"+match[4];
    if (Number(match[3]) > 23 || Number(match[4]) > 59 || end <= times[0]) return null;
    times.push(end);
  }
  const at = [date[1], date[2].padStart(2, "0"), date[3].padStart(2, "0")].join("-") + "T" + times[0];
  const value = new Date(at);
  if (!Number.isFinite(value.getTime()) || localMinute(value) !== at) return null;
  return { title, at, times, value };
}
