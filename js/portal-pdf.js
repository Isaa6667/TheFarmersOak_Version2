/*
 * PDF reports for the staff portal, made entirely in the browser: no library and nothing sent anywhere.
 * PdfDoc is a small writer (text, shapes, tables, one logo image) using the fonts built into every PDF reader.
 * The report parts below it are put together by window.PortalPdf.create(), which portal.js calls.
 */
(() => {
  "use strict";

  /* ------------------------------------------------------------------
     Writer
     ------------------------------------------------------------------ */
  // Widths of characters 32 to 255 (Windows-1252) for Helvetica, Helvetica Bold and Times Bold, per 1000 units.
  const WIDTHS = {
    sans: "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584 750 556 278 222 556 333 1000 556 556 333 1000 667 333 1000 278 611 278 278 222 222 333 333 350 556 1000 333 1000 500 333 944 278 500 667 278 333 556 556 556 556 260 556 333 737 370 556 584 333 737 552 400 549 333 333 333 576 537 333 333 333 365 556 834 834 834 611 667 667 667 667 667 667 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 500 556 556 556 556 278 278 278 278 556 556 556 556 556 556 556 549 611 556 556 556 556 500 556 500".split(" ").map(Number),
    bold: "278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584 750 556 278 278 556 500 1000 556 556 333 1000 667 333 1000 278 611 278 278 278 278 500 500 350 556 1000 333 1000 556 333 944 278 500 667 278 333 556 556 556 556 280 556 333 737 370 556 584 333 737 552 400 549 333 333 333 576 556 333 333 333 365 556 834 834 834 611 722 722 722 722 722 722 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 556 556 556 556 556 278 278 278 278 611 611 611 611 611 611 611 549 611 611 611 611 611 556 611 556".split(" ").map(Number),
    serif: "250 333 555 500 500 1000 833 278 333 333 500 570 250 333 250 278 500 500 500 500 500 500 500 500 500 500 333 333 570 570 570 500 930 722 667 722 722 667 611 778 778 389 500 778 667 944 722 778 611 778 722 556 667 722 722 1000 722 722 667 333 278 333 581 500 333 500 556 444 556 444 333 500 556 278 333 556 278 833 556 500 556 556 444 389 333 556 500 722 500 500 444 394 220 394 520 778 500 250 333 500 500 1000 500 500 333 1000 556 333 1000 250 667 250 250 333 333 500 500 350 500 1000 333 1000 389 333 722 250 444 722 250 333 500 500 500 500 220 500 333 747 300 500 570 333 747 500 400 549 300 300 333 576 540 334 333 300 330 500 750 750 750 500 722 722 722 722 722 722 1000 722 667 667 667 667 389 389 389 389 722 722 778 778 778 778 778 570 778 722 722 722 722 722 611 556 500 500 500 500 500 500 722 444 444 444 444 444 278 278 278 278 500 556 500 500 500 500 500 549 500 556 556 556 556 500 556 500".split(" ").map(Number)
  };
  const FONTS = { sans: "Helvetica", bold: "Helvetica-Bold", serif: "Times-Bold" };
  const CP1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";

  /** Built-in PDF fonts only hold Western characters. Other accents are dropped, anything else becomes "?". */
  function encode(value) {
    let out = "";
    for (const char of String(value ?? "").replace(/[\r\n\t]+/g, " ")) {
      const code = char.codePointAt(0);
      if ((code >= 32 && code < 127) || (code >= 160 && code < 256)) { out += char; continue; }
      const special = CP1252.indexOf(char);
      if (special >= 0 && code > 255) { out += String.fromCharCode(128 + special); continue; }
      const plain = char.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
      if (plain && [...plain].every(part => part >= " " && part <= "~")) { out += plain; continue; }
      if (!/\p{M}|\p{Cf}|\p{Cc}/u.test(char)) out += "?";
    }
    return out;
  }
  const printable = value => Boolean(value) && !encode(value).includes("?");

  const widthOf = (encoded, font, size) => {
    let total = 0;
    for (let i = 0; i < encoded.length; i++) total += WIDTHS[font][encoded.charCodeAt(i) - 32] || 0;
    return total * size / 1000;
  };
  const num = value => String(Math.round(value * 100) / 100);
  const rgb = hex => [1, 3, 5].map(at => num(parseInt(hex.slice(at, at + 2), 16) / 255)).join(" ");
  const literal = encoded => `(${encoded.replace(/[\\()]/g, "\\$&")})`;

  const PAGE = { width: 595.28, height: 841.89, margin: 42, top: 62, bottom: 54 };
  const INK = "#2b2f2b", MUTED = "#56625a", LINE = "#d5ded3", GREEN = "#23422f", SOFT = "#f1f5f0", RED = "#8b2e22";

  class PdfDoc {
    constructor({ title, logo }) {
      this.title = title;
      this.logo = logo;
      this.pages = [];
      this.left = PAGE.margin;
      this.width = PAGE.width - PAGE.margin * 2;
      this.addPage();
    }

    addPage() {
      this.page = [];
      this.pages.push(this.page);
      this.y = PAGE.top;
    }

    get space() { return PAGE.height - PAGE.bottom - this.y; }

    /** Starts a new page unless this much height is left on the current one. */
    room(height) {
      if (height <= this.space) return false;
      this.addPage();
      return true;
    }

    rect(x, y, width, height, color, page = this.page) {
      page.push(`${rgb(color)} rg ${num(x)} ${num(PAGE.height - y - height)} ${num(width)} ${num(height)} re f`);
    }

    /** y is the top of the line of text. */
    text(x, y, value, { size = 9.5, font = "sans", color = INK, align = "left", max = 0, page = this.page } = {}) {
      let encoded = encode(value);
      if (max && widthOf(encoded, font, size) > max) {
        while (encoded && widthOf(`${encoded}\u0085`, font, size) > max) encoded = encoded.slice(0, -1);
        encoded = `${encoded.trimEnd()}\u0085`;
      }
      const width = widthOf(encoded, font, size);
      const start = align === "right" ? x - width : align === "center" ? x - width / 2 : x;
      page.push(`BT ${rgb(color)} rg /${font} ${num(size)} Tf ${num(start)} ${num(PAGE.height - y - size * .8)} Td ${literal(encoded)} Tj ET`);
    }

    wrap(value, width, { size = 9.5, font = "sans" } = {}) {
      const fits = text => widthOf(encode(text), font, size) <= width;
      const lines = [];
      for (const paragraph of String(value ?? "").split(/\r?\n/)) {
        let line = "";
        for (let word of paragraph.split(/\s+/)) {
          while (word.length > 1 && !fits(word)) {
            let cut = word.length - 1;
            while (cut > 1 && !fits(word.slice(0, cut))) cut--;
            if (line) { lines.push(line); line = ""; }
            lines.push(word.slice(0, cut));
            word = word.slice(cut);
          }
          const next = line ? `${line} ${word}` : word;
          if (fits(next)) line = next;
          else { lines.push(line); line = word; }
        }
        lines.push(line);
      }
      return lines;
    }

    paragraph(value, { size = 9.5, font = "sans", color = INK, gap = 8 } = {}) {
      for (const line of this.wrap(value, this.width, { size, font })) {
        this.room(size * 1.4);
        this.text(this.left, this.y, line, { size, font, color });
        this.y += size * 1.4;
      }
      this.y += gap;
    }

    /** keep: the height that must fit under the heading, so it is never left alone at the foot of a page. */
    heading(value, note = "", keep = 120) {
      if (this.y > PAGE.top) this.y += 12;
      this.room(keep);
      this.text(this.left, this.y, value, { size: 15, font: "serif", color: GREEN });
      if (note) this.text(this.left + this.width, this.y + 5, note, { size: 8.5, color: MUTED, align: "right" });
      this.y += 20;
      this.rect(this.left, this.y, this.width, 1.2, LINE);
      this.y += 10;
    }

    stats(items, perRow = 4) {
      const gap = 8, height = 52, width = (this.width - gap * (perRow - 1)) / perRow;
      for (let start = 0; start < items.length; start += perRow) {
        this.room(height + gap);
        items.slice(start, start + perRow).forEach(([label, value, note], index) => {
          const x = this.left + index * (width + gap);
          this.rect(x, this.y, width, height, SOFT);
          this.text(x + 9, this.y + 8, label, { size: 8, font: "bold", color: MUTED, max: width - 16 });
          this.text(x + 9, this.y + 19, value, { size: 16, font: "serif", color: GREEN, max: width - 16 });
          if (note) this.text(x + 9, this.y + 39, note, { size: 7.5, color: MUTED, max: width - 14 });
        });
        this.y += height + gap;
      }
      this.y += 4;
    }

    /** columns: { label, width (share), align }. Cells are strings or { text, font, color }. */
    table(columns, rows, { empty = "Nothing in this period.", size = 8.8 } = {}) {
      if (!rows.length) { this.paragraph(empty, { color: MUTED }); return; }
      const shares = columns.reduce((sum, column) => sum + column.width, 0);
      const widths = columns.map(column => column.width / shares * this.width);
      const edges = widths.map((_, index) => this.left + widths.slice(0, index).reduce((sum, width) => sum + width, 0));
      const place = index => columns[index].align === "right" ? edges[index] + widths[index] - 6 : edges[index] + 6;
      const step = size * 1.35, headerHeight = 18, padding = 8;
      const header = () => {
        this.rect(this.left, this.y, this.width, headerHeight, GREEN);
        columns.forEach((column, index) =>
          this.text(place(index), this.y + 5, column.label, { size: 8.2, font: "bold", color: "#ffffff", align: column.align, max: widths[index] - 8 }));
        this.y += headerHeight;
      };
      const freshPage = PAGE.height - PAGE.bottom - PAGE.top - headerHeight;
      this.room(60);
      header();
      rows.forEach((row, rowIndex) => {
        const cells = row.map((cell, index) => {
          const item = cell && typeof cell === "object" ? cell : { text: cell };
          return { ...item, lines: this.wrap(item.text, widths[index] - 12, { size, font: item.font || "sans" }) };
        });
        const most = Math.max(...cells.map(cell => cell.lines.length));
        for (let from = 0; from < most;) {
          const whole = (most - from) * step + padding;
          // A row moves to the next page if it fits there whole. Only a row longer than a page is split.
          if (whole > this.space && (whole <= freshPage || this.space < step * 4)) { this.addPage(); header(); }
          const count = Math.min(most - from, Math.floor((this.space - padding) / step));
          const height = count * step + padding;
          if (rowIndex % 2) this.rect(this.left, this.y, this.width, height, "#f7faf6");
          cells.forEach((cell, index) => cell.lines.slice(from, from + count).forEach((line, at) =>
            this.text(place(index), this.y + 4.5 + at * step, line, { size, font: cell.font, color: cell.color, align: columns[index].align })));
          this.y += height;
          this.rect(this.left, this.y - .5, this.width, .5, LINE);
          from += count;
        }
      });
      this.y += 10;
    }

    finish({ footer }) {
      this.pages.forEach((page, index) => {
        const bottom = PAGE.height - 34, end = this.left + this.width;
        this.rect(this.left, bottom - 8, this.width, .75, LINE, page);
        this.text(this.left, bottom, footer, { size: 7.8, color: MUTED, page });
        this.text(end, bottom, `Page ${index + 1} of ${this.pages.length}`, { size: 7.8, color: MUTED, align: "right", page });
        if (index) {
          this.text(this.left, 30, this.title, { size: 9, font: "bold", color: GREEN, page, max: this.width - 130 });
          this.text(end, 30, "The Farmers Oak", { size: 9, color: MUTED, align: "right", page });
          this.rect(this.left, 45, this.width, .75, LINE, page);
        }
      });

      const bytes = text => Uint8Array.from(text, char => char.charCodeAt(0) & 255);
      const objects = [];
      const add = (...parts) => { objects.push(parts); return objects.length; };
      add("<< /Type /Catalog /Pages 2 0 R /Lang (en-GB) >>");
      add(null); // the page list, filled in once the pages exist
      const fonts = Object.entries(FONTS).map(([key, name]) =>
        `/${key} ${add(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`)} 0 R`).join(" ");
      const image = this.logo
        ? add(`<< /Type /XObject /Subtype /Image /Width ${this.logo.width} /Height ${this.logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${this.logo.bytes.length} >>\nstream\n`, this.logo.bytes, "\nendstream")
        : 0;
      const resources = `<< /Font << ${fonts} >>${image ? ` /XObject << /logo ${image} 0 R >>` : ""} >>`;
      const kids = this.pages.map(page => {
        const content = page.join("\n");
        const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
        return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources ${resources} /Contents ${stream} 0 R >>`);
      });
      objects[1] = [`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map(kid => `${kid} 0 R`).join(" ")}] >>`];
      const info = add(`<< /Title ${literal(encode(this.title))} /Author (The Farmers Oak) /Producer (The Farmers Oak staff portal) >>`);

      const chunks = [];
      let length = 0;
      const write = part => {
        const chunk = typeof part === "string" ? bytes(part) : part;
        chunks.push(chunk);
        length += chunk.length;
      };
      write("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
      const offsets = objects.map((parts, index) => {
        const at = length;
        write(`${index + 1} 0 obj\n`);
        parts.forEach(write);
        write("\nendobj\n");
        return at;
      });
      const xref = length;
      write(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(at => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`);
      write(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
      return new Blob(chunks, { type: "application/pdf" });
    }
  }

  /** The white logo on the header green, as a JPEG the PDF can hold. A report still works without it. */
  async function loadLogo() {
    try {
      const size = 220;
      const image = new Image();
      image.src = "/images/logo-white.png";
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const context = canvas.getContext("2d");
      context.fillStyle = GREEN;
      context.fillRect(0, 0, size, size);
      const scale = Math.min(size / image.naturalWidth, size / image.naturalHeight);
      const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
      context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .92));
      return { width: size, height: size, bytes: new Uint8Array(await blob.arrayBuffer()) };
    } catch { return null; }
  }

  /* ------------------------------------------------------------------
     Report parts
     ------------------------------------------------------------------ */
  const { hm, RAMP, heatLevel, WEEKDAYS, longDate, weekday, addDays, daysBetween, hourLabel, change } = window.PortalStats;
  const DISCIPLINE = ["verbal_warning", "warning", "strike", "suspension", "termination"];
  const POSITIVE = ["promotion", "commendation", "training"];
  const right = (label, width) => ({ label, width, align: "right" });
  const strong = text => ({ text, font: "bold" });
  const personName = person => printable(person.name) ? person.name : person.username || person.name || `User ${person.userId}`;

  function cover(doc, heading, lines) {
    doc.rect(0, 0, PAGE.width, 112, GREEN);
    if (doc.logo) doc.page.push(`q 70 0 0 70 ${num(PAGE.width - PAGE.margin - 70)} ${num(PAGE.height - 91)} cm /logo Do Q`);
    doc.text(doc.left, 24, "The Farmers Oak", { size: 10, font: "bold", color: "#cfdccb" });
    doc.text(doc.left, 38, heading, { size: 23, font: "serif", color: "#ffffff", max: doc.width - 90 });
    lines.forEach((line, index) => doc.text(doc.left, 70 + index * 13, line, { size: 9, color: "#ffffff", max: doc.width - 90 }));
    doc.y = 130;
  }

  function heatLegend(doc, max) {
    let x = doc.left + doc.width - RAMP.length * 13 - 64;
    doc.text(x - 6, doc.y + 1, "None", { size: 7.5, color: MUTED, align: "right" });
    for (const color of RAMP) { doc.rect(x, doc.y, 12, 9, color); x += 13; }
    doc.text(x + 4, doc.y + 1, `up to ${hm(max)}`, { size: 7.5, color: MUTED });
    doc.y += 20;
  }

  /** Day of the week by hour of the day. */
  function weekHeat(doc, grid) {
    const max = Math.max(0, ...grid.flat());
    const labels = 62, totals = 48, height = 17;
    const cell = (doc.width - labels - totals) / 24;
    doc.room(height * 7 + 45);
    for (let hour = 0; hour < 24; hour += 3) doc.text(doc.left + labels + hour * cell, doc.y, hourLabel(hour), { size: 7.5, color: MUTED });
    doc.text(doc.left + doc.width, doc.y, "Total", { size: 7.5, color: MUTED, align: "right" });
    doc.y += 12;
    grid.forEach((row, day) => {
      doc.text(doc.left, doc.y + 4.5, WEEKDAYS[day], { size: 8.5 });
      row.forEach((secs, hour) => doc.rect(doc.left + labels + hour * cell, doc.y, cell - 1.5, height - 1.5, RAMP[heatLevel(secs, max)]));
      doc.text(doc.left + doc.width, doc.y + 4.5, hm(row.reduce((sum, secs) => sum + secs, 0)), { size: 8, align: "right" });
      doc.y += height;
    });
    doc.y += 7;
    heatLegend(doc, max);
  }

  /** One square a day, one column a week. */
  function calendarHeat(doc, byDay, from, to) {
    const start = addDays(from, -weekday(from));
    const weeks = Math.ceil(daysBetween(start, to) / 7);
    const labels = 34, cell = Math.min(16, (doc.width - labels) / weeks);
    const max = Math.max(0, ...Object.values(byDay));
    doc.room(cell * 7 + 45);
    let lastMonth = "", lastX = -100;
    for (let week = 0; week < weeks; week++) {
      const month = new Date(`${addDays(start, week * 7)}T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
      const x = doc.left + labels + week * cell;
      if (month !== lastMonth && x - lastX > 24) { doc.text(x, doc.y, month, { size: 7.5, color: MUTED }); lastX = x; }
      lastMonth = month;
    }
    doc.y += 11;
    for (let row = 0; row < 7; row++) {
      if (row % 2 === 0) doc.text(doc.left, doc.y + row * cell + cell / 2 - 4, WEEKDAYS[row].slice(0, 3), { size: 7.5, color: MUTED });
      for (let week = 0; week < weeks; week++) {
        const day = addDays(start, week * 7 + row);
        if (day < from || day > to) continue;
        doc.rect(doc.left + labels + week * cell, doc.y + row * cell, cell - 1.5, cell - 1.5, RAMP[heatLevel(byDay[day] || 0, max)]);
      }
    }
    doc.y += cell * 7 + 6;
    heatLegend(doc, max);
  }

  /** Time in game per day, or per week when the period is long. On duty is the lower part of each bar. */
  function trend(doc, columns) {
    const height = 110, max = Math.max(1, ...columns.map(column => column.game));
    doc.room(height + 45);
    doc.rect(doc.left, doc.y, 9, 9, "#b9812a");
    doc.text(doc.left + 13, doc.y + 1, "On duty", { size: 8, color: MUTED });
    doc.rect(doc.left + 54, doc.y, 9, 9, "#2f7d4f");
    doc.text(doc.left + 67, doc.y + 1, "In game, off duty", { size: 8, color: MUTED });
    if (max > 1) doc.text(doc.left + doc.width, doc.y + 1, `Tallest bar: ${hm(max)}`, { size: 8, color: MUTED, align: "right" });
    doc.y += 18;
    const step = doc.width / columns.length, bar = Math.min(26, Math.max(2, step - 2.5));
    const every = Math.ceil(44 / step);
    columns.forEach((column, index) => {
      const x = doc.left + index * step + (step - bar) / 2;
      const total = column.game / max * height, duty = Math.min(total, column.duty / max * height);
      if (total > 0) doc.rect(x, doc.y + height - total, bar, total, "#2f7d4f");
      if (duty > 0) {
        doc.rect(x, doc.y + height - duty, bar, duty, "#b9812a");
        if (total - duty > 3) doc.rect(x, doc.y + height - duty - 1, bar, 1, "#ffffff");
      }
      if (index % every === 0) doc.text(x + (index ? bar / 2 : 0), doc.y + height + 5, column.label, { size: 7.2, color: MUTED, align: index ? "center" : "left" });
    });
    doc.rect(doc.left, doc.y + height, doc.width, .8, "#93a194");
    doc.y += height + 22;
  }

  const deltaNote = (now, before) => before === undefined ? "" : change(now, before).text;

  function historyNote(doc, { trackingSince, from }) {
    if (trackingSince && trackingSince > from) {
      doc.paragraph(`The portal's day-by-day activity starts on ${longDate(trackingSince)}, so earlier days are not counted.`, { color: MUTED, size: 8.5 });
    }
  }

  function activitySection(doc, report) {
    const { stats, previous, activityError } = report;
    doc.heading("Game activity", "", stats ? 250 : 60);
    if (!stats) { doc.paragraph(activityError || "Game activity was not available when this report was made.", { color: MUTED }); return; }
    historyNote(doc, report);
    doc.stats([
      ["Time in game", hm(stats.game), deltaNote(stats.game, previous?.game)],
      ["Time on duty", hm(stats.duty), stats.game ? `${Math.round(stats.duty / stats.game * 100)}% of time in game` : ""],
      ["Active staff", String(stats.active), `of ${stats.people.length} tracked`],
      ["Shifts done", String(stats.shifts), deltaNote(stats.shifts, previous?.shifts)]
    ]);
    trend(doc, stats.columns);
    doc.heading("Busiest times", "UK time, all staff added together", 210);
    weekHeat(doc, stats.grid);
    if (stats.peak) doc.paragraph(`Busiest hour of the week: ${WEEKDAYS[stats.peak.day]}, ${hourLabel(stats.peak.hour)} to ${hourLabel((stats.peak.hour + 1) % 24)}.`, { color: MUTED, size: 9 });
  }

  function leaderboard(doc, { stats, goal, recordedDays }) {
    if (!stats) return;
    // Averages only count days the game was recording, so a new tracker does not make everyone look idle.
    const weeks = recordedDays / 7;
    const weekly = goal && recordedDays >= 7;
    doc.heading("Activity by staff member", weekly ? `Target: ${goal} hour${goal === 1 ? "" : "s"} in game a week` : "");
    doc.table([
      { label: "Staff member", width: 23 }, { label: "Rank", width: 20 }, right("In game", 11), right("On duty", 11),
      right("Shifts", 8), right("Days active", 12), ...(weekly ? [right("A week", 17)] : [])
    ], stats.people.map(person => {
      const average = person.game / weeks, met = average >= goal * 3600;
      return [strong(personName(person)), person.role || "", hm(person.game), hm(person.duty), String(person.shifts), String(person.daysActive),
        ...(weekly ? [{ text: `${hm(average)}${met ? "" : " (under)"}`, color: met ? INK : RED }] : [])];
    }), { empty: "The game has not tracked anyone yet." });
  }

  function departmentSection(doc, departments) {
    if (!departments?.length) return;
    doc.heading("Departments");
    doc.table([{ label: "Department", width: 30 }, right("Tracked staff", 14), right("Active", 10), right("In game", 14), right("On duty", 14), right("Average each", 14)],
      departments.map(row => [strong(row.name), String(row.members), String(row.active), hm(row.game), hm(row.duty), hm(row.game / row.members)]));
  }

  function actionsSection(doc, { records, labels, details, single }) {
    const { actions } = records;
    const count = types => actions.filter(action => types.includes(action.type)).length;
    doc.heading("HR actions", `${actions.length} in this period`, 150);
    doc.stats([
      ["Positive", String(count(POSITIVE)), "promotion, praise, training"],
      ["Disciplinary", String(count(DISCIPLINE)), "warnings, strikes and more"],
      ["Still in force", String(actions.filter(action => action.status === "active" && DISCIPLINE.includes(action.type)).length), "disciplinary actions"],
      ["Other", String(actions.length - count(POSITIVE) - count(DISCIPLINE)), "transfers, leave and more"]
    ]);
    doc.table([
      { label: "Date", width: 14 }, ...(single ? [] : [{ label: "Staff member", width: 18 }]), { label: "Action", width: 18 },
      { label: "Status", width: 11 }, { label: "Logged by", width: 14 }, ...(details ? [{ label: "Reason", width: 34 }] : [])
    ], actions.map(action => [
      longDate(action.day), ...(single ? [] : [strong(personName(action))]),
      { text: labels[action.type] || action.type, color: DISCIPLINE.includes(action.type) ? RED : INK },
      action.status.charAt(0).toUpperCase() + action.status.slice(1).replace(/_/g, " "), action.createdBy || "",
      ...(details ? [action.details || ""] : [])
    ]), { empty: "No HR actions in this period." });
  }

  function notesSection(doc, notes, categories) {
    doc.heading("Management notes", `${notes.length} in this period`);
    doc.table([{ label: "Date", width: 14 }, { label: "Type", width: 14 }, { label: "Written by", width: 14 }, { label: "Note", width: 52 }],
      notes.map(note => [longDate(note.day), categories[note.category] || "General", note.createdBy || "", note.body]), { empty: "No notes in this period." });
  }

  function leaveSection(doc, leave, single) {
    doc.heading("Approved leave");
    doc.table([...(single ? [] : [{ label: "Staff member", width: 34 }]), { label: "First day", width: 24 }, { label: "Last day", width: 24 }, right("Days", 12)],
      leave.map(row => [...(single ? [] : [strong(personName(row))]), longDate(row.startsOn), longDate(row.endsOn), String(daysBetween(row.startsOn, row.endsOn))]),
      { empty: "No approved leave in this period." });
  }

  function rotaSection(doc, shifts, single) {
    const running = shifts.filter(shift => shift.status !== "cancelled");
    doc.heading(single ? "Shifts hosted or signed up to" : "Shift rota");
    if (!single) doc.stats([
      ["Shifts on the rota", String(shifts.length), ""],
      ["Cancelled", String(shifts.length - running.length), ""],
      ["Without a host", String(running.filter(shift => !shift.hostId).length), ""],
      ["Average sign-ups", running.length ? (running.reduce((sum, shift) => sum + shift.signups, 0) / running.length).toFixed(1) : "0", "per shift"]
    ]);
    doc.table([{ label: "Date", width: 24 }, { label: "Shift", width: 30 }, { label: "Host", width: 20 }, right("Sign-ups", 10), { label: "Status", width: 14 }],
      shifts.map(shift => [
        new Date(shift.startsAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }),
        strong(shift.title), shift.hostName || "No host", String(shift.signups),
        shift.status === "cancelled" ? { text: "Cancelled", color: RED } : "Scheduled"
      ]), { empty: "No shifts in this period." });
  }

  function rosterSection(doc, roster, statuses) {
    const count = (...wanted) => String(roster.filter(member => wanted.includes(member.status)).length);
    doc.heading("Staff roster", `As of ${longDate(window.PortalStats.today())}`, 150);
    doc.stats([["On the roster", String(roster.length), ""], ["Active", count("active"), ""],
      ["On leave", count("loa"), ""], ["Suspended or inactive", count("suspended", "inactive"), ""]]);
    doc.table([{ label: "Staff member", width: 20 }, { label: "Username", width: 20 }, { label: "Rank", width: 18 }, { label: "Department", width: 17 }, { label: "Status", width: 20 }, { label: "Joined", width: 14 }],
      roster.map(member => [strong(personName(member)), member.username, member.role || "", member.department || "None", statuses[member.status] || member.status, member.joined ? longDate(member.joined) : ""]),
      { empty: "Nobody is in the directory." });
  }

  function personSection(doc, report) {
    const { member, statuses, stats, previous, from, to, activityError } = report;
    doc.heading("Profile");
    doc.table([{ label: "Detail", width: 24 }, { label: "Record", width: 70 }], [
      [strong("Name"), personName(member)], [strong("Roblox username"), member.username], [strong("Rank"), member.role || "Not synced"],
      [strong("Position"), member.position || "None"], [strong("Department"), member.department || "None"],
      [strong("Status"), statuses[member.status] || member.status], [strong("Joined"), member.joined ? longDate(member.joined) : "Not recorded"]
    ]);
    const own = stats?.people[0];
    doc.heading("Game activity");
    if (!own) { doc.paragraph(activityError || "The game has no activity recorded for this person.", { color: MUTED }); return; }
    historyNote(doc, report);
    doc.stats([
      ["Time in game", hm(own.game), deltaNote(own.game, previous?.game)],
      ["Time on duty", hm(own.duty), own.game ? `${Math.round(own.duty / own.game * 100)}% of time in game` : ""],
      ["Shifts done", String(own.shifts), `${own.sessions} visit${own.sessions === 1 ? "" : "s"} to the game`],
      ["Days active", String(own.daysActive), own.daysActive ? `${hm(own.game / own.daysActive)} on an active day` : ""]
    ]);
    doc.heading("Day by day", "Time in game", 190);
    calendarHeat(doc, own.byDay, from, to);
    doc.heading("Usual times", "UK time", 210);
    weekHeat(doc, stats.grid);
  }

  const HEADINGS = { full: "Full staff report", activity: "Activity report", conduct: "Conduct and HR report", roster: "Staff roster", person: "Staff report" };

  /** Builds a report from the data portal.js collected. Returns { blob, filename }. */
  async function create(report) {
    const { type, records } = report;
    const single = type === "person";
    const heading = single ? `Staff report: ${personName(report.member)}` : HEADINGS[type];
    const period = type === "roster" ? longDate(window.PortalStats.today()) : `${longDate(report.from)} to ${longDate(report.to)}`;
    const doc = new PdfDoc({ title: `${heading}, ${period}`, logo: await loadLogo() });
    const made = new Date().toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
    cover(doc, heading, [`${period}${report.scope ? `, ${report.scope}` : ""}`, `Made by ${report.madeBy}, ${made}`]);

    if (single) personSection(doc, report);
    if (type === "full" || type === "activity") {
      activitySection(doc, report);
      departmentSection(doc, report.departments);
      leaderboard(doc, report);
    }
    if (["full", "conduct", "person"].includes(type)) {
      actionsSection(doc, { ...report, single });
      if (single && report.details && records.notes) notesSection(doc, records.notes, report.noteLabels);
      if (records.leave) leaveSection(doc, records.leave, single);
    }
    if ((type === "full" || single) && records.shifts) rotaSection(doc, records.shifts, single);
    if (type === "full" || type === "roster") rosterSection(doc, report.roster, report.statuses);

    const slug = encode(heading).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return {
      blob: doc.finish({ footer: "The Farmers Oak staff portal. Confidential: do not share outside the staff team." }),
      filename: `${slug}-${type === "roster" ? window.PortalStats.today() : `${report.from}-to-${report.to}`}.pdf`
    };
  }

  window.PortalPdf = { create };
})();
