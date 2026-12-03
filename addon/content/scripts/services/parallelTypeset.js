/* Zotero typesetting adapter for the RetainPDF line breaker and bounded font search.
 * Upstream versions and MIT notices are in NOTICE.md. Adapter: AGPL-3.0-or-later. */
(function () {
  let rendering;
  function engine() {
    if (!rendering) {
      const scope = {};
      for (const file of ["uax14-data.js", "linebreak.js", "rects.js", "fill-policy.js", "widen-policy.js"])
        Services.scriptloader.loadSubScript(`${DeepRead.rootURI}content/lib/retainpdf/rendering/${file}`, scope);
      rendering = scope.RetainPdfRendering;
    }
    return rendering;
  }
  const h = (doc, tag) => doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
  const titleWords = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null;

  function collect(node, runs, style) {
    if (node.nodeType === 3) {
      if (node.nodeValue) runs.push({ ...style, text: node.nodeValue });
      return;
    }
    if (node.classList?.contains("dr-parallel-atom")) {
      const { widthEm, heightEm, depthEm } = node.dataset;
      runs.push({
        node,
        text: "\uFFFC",
        widthEm: Number(widthEm),
        heightEm: Number(heightEm),
        depthEm: Number(depthEm)
      });
      return;
    }
    if ((node.dataset?.referenceStart || node.dataset?.sourceLineStart) && runs.some(r => r.text.trim()))
      runs.push({ ...style, text: "\u2028" });
    const next = {
      bold: style.bold || ["strong", "b"].includes(node.localName),
      italic: style.italic || ["em", "i"].includes(node.localName),
      mono: style.mono || node.classList?.contains("dr-paper-code"),
      color: node.style?.color || style.color,
      link: node.dataset?.sourceLink ?? style.link
    };
    for (const child of node.childNodes) collect(child, runs, next);
  }

  function preparedRuns(doc, fragment, unit, style) {
    const runs = [];
    collect(fragment, runs, { bold: unit.title && unit.boldTitle, italic: unit.allItalic });
    while (runs.length && !runs.at(-1).text.trim()) runs.pop();
    if (runs.length) runs.at(-1).text = runs.at(-1).text.trimEnd();
    const engineText = engine().TextLinebreak;
    const chinese = /^zh(?:-|$)/iu.test(unit.language || "");
    const ctx = h(doc, "canvas").getContext("2d"),
      segments = [],
      textChunks = [];
    let index = 0,
      widths = [];
    // The engine shapes one text chunk between each pair of inline objects.
    // UTF-16 offsets remain valid across run boundaries and surrogate pairs.
    for (const r of runs) {
      if (chinese && !r.node && !r.mono) r.text = r.text
        .replace(/([图圖表式第])[ \u2009]+(?=[0-9(（])/gu,"$1\u00a0")
        .replace(/([0-9])[ \u2009]+(?=(?:Hz|kHz|MHz|GHz|mm|cm|km|kg|ms|K|°C)\b)/gu,"$1\u00a0");
      r.start = index;
      index += r.text.length;
      r.end = index;
      if (r.node || r.text === engineText.LINE_SEPARATOR) {
        if (widths.length) {
          textChunks.push(widths);
          widths = [];
        }
        segments.push(r.node
          ? { type: "math", widthEm: r.widthEm, heightEm: r.heightEm, depthEm: r.depthEm }
          : { type: "text", value: r.text });
      } else {
        segments.push({ type: "text", value: r.text });
        const family=r.mono ? style.getPropertyValue("--dr-paper-code").trim() || "monospace" : style.fontFamily;
        ctx.font = `${r.italic || style.fontStyle==="italic" ? "italic" : "normal"} ${r.bold ? "bold" : style.fontWeight} 100px ${family}`;
        for (const ch of r.text) {
          widths.push(ctx.measureText(ch).width / 100);
          if (ch.length === 2) widths.push(0);
        }
      }
    }
    if (widths.length) textChunks.push(widths);
    let chunk = 0;
    const prepared = engineText.prepare(segments, {
      ascender: 0.82,
      descender: 0.18,
      shape: () => textChunks[chunk++]
    }, {rules:chinese ? "cjk" : "typst"});
    return { runs, prepared };
  }

  function lineContent(ink, runs, start, end, copyAtoms) {
    const doc = ink.ownerDocument;
    for (const r of runs) {
      if (r.end <= start) continue;
      if (r.start >= end) break;
      if (r.node) {
        if (copyAtoms) {
          const copy=r.node.cloneNode(true);
          const originals=r.node.querySelectorAll("canvas");
          copy.querySelectorAll("canvas").forEach((c,i)=>c.getContext("2d").drawImage(originals[i],0,0));
          ink.append(copy);
        } else ink.append(r.node);
        continue;
      }
      let part = doc.createTextNode(
        r.text.slice(Math.max(0, start - r.start), Math.min(r.text.length, end - r.start))
      );
      if (r.bold) {
        const mark = h(doc, "strong");
        mark.append(part);
        part = mark;
      }
      if (r.italic) {
        const mark = h(doc, "em");
        mark.append(part);
        part = mark;
      }
      if (r.color || r.link != null || r.mono) {
        const span = h(doc, r.link != null ? "a" : "span");
        if(r.mono)span.classList.add("dr-paper-code");
        if (r.color) span.style.color = r.color;
        if (r.link != null) {
          span.href = "#";
          span.dataset.sourceLink = r.link;
        }
        span.append(part);
        part = span;
      }
      ink.append(part);
    }
  }

  function makeLine(doc, runs, start, end, copyAtoms = false, sentences = null) {
    const line = h(doc, "div");
    line.className = "dr-parallel-line";
    const ink = h(doc, "span");
    ink.className = "dr-parallel-line-ink";
    line.append(ink);
    let cursor = start;
    for (const [index, sentence] of (sentences || []).entries()) {
      const from = Math.max(start, sentence.start), to = Math.min(end, sentence.end);
      if (from >= to) continue;
      if (cursor < from) lineContent(ink, runs, cursor, from, copyAtoms);
      const part = h(doc, "span");
      part.dataset.parallelSentence = String(index);
      lineContent(part, runs, from, to, copyAtoms);
      ink.append(part);
      cursor = to;
    }
    if (cursor < end) lineContent(ink, runs, cursor, end, copyAtoms);
    return line;
  }

  function wordBreaks(prepared, breaker, lead) {
    const inside = new Set();
    for (const { index, segment, isWordLike } of titleWords.segment(prepared.text)) {
      if (!isWordLike || !/\p{Script=Han}/u.test(segment)) continue;
      for (let i = 1; i < segment.length; i++) inside.add(index + i);
    }
    const breaks = breaker.breakOpportunities(prepared.text, lead, prepared.rules)
      .filter(point => point.mandatory || !inside.has(point.position));
    const breakSets = lead ? [null, breaks] : [breaks, null];
    return { prepared: { ...prepared, breakSets }, inside };
  }

  function justifyChinese(content, width, firstInset, nextInset, continues, size, gaps) {
    const rows = Array.from(content.children);
    for (const [i, row] of rows.entries()) {
      const last = i === rows.length - 1;
      if (last && !continues) break;
      const ink = row.firstChild,
        room = width - (i ? nextInset : firstInset);
      // The actual DOM widths include links and reused mathematical glyphs.
      // A sparse line stays ragged when justification would over-stretch it.
      const slack = room - ink.offsetWidth;
      if (slack <= 0 || slack > gaps[i] * size * .09) continue;
      // The zero-width baseline probe is an inline object. If it participates
      // in justification, Gecko puts a gap before the very first Chinese glyph.
      const text = h(content.ownerDocument, "span");
      const children = Array.from(ink.childNodes);
      if (children[0]?.classList?.contains("dr-parallel-baseline")) children.shift();
      text.append(...children);
      Object.assign(text.style, {
        display: "inline-block",
        width: room + "px",
        whiteSpace: "nowrap",
        verticalAlign: "baseline",
        textAlign: "justify",
        textAlignLast: "justify",
        textJustify: "auto"
      });
      ink.append(text);
    }
  }

  function inlineMath(box, fragment, type, ascent) {
    const doc=box.ownerDocument;
    // Use the same atom representation for OCR TeX and native PDF glyph crops.
    for (const math of fragment.querySelectorAll(".katex, math")) {
      if (math.parentElement?.closest(".katex, .dr-parallel-atom, .katex-display") || math.getAttribute("display")==="block") continue;
      const atom=h(doc,"span"), measure=h(doc,"span"), probe=h(doc,"span"), inner=h(doc,"span");
      atom.className="dr-parallel-atom"; atom.setAttribute("role","math");
      const label=math.getAttribute("aria-label");
      if(label)atom.setAttribute("aria-label",label);
      Object.assign(atom.style,{display:"inline-block",position:"relative",lineHeight:"0"});
      measure.style.cssText="position:absolute;visibility:hidden;white-space:nowrap;line-height:0";
      probe.style.cssText="display:inline-block;width:0;height:0;vertical-align:baseline";
      inner.style.cssText="display:inline-block;vertical-align:baseline;line-height:normal";
      math.replaceWith(atom);inner.append(math);measure.append(probe,inner);box.append(measure);
      const bounds=inner.getBoxQuads({relativeTo:measure})[0]?.getBounds();
      const base=probe.getBoxQuads({relativeTo:measure})[0]?.p1.y;
      if (bounds?.height>0 && Number.isFinite(base)) {
        const height=bounds.height/type.size, depth=Math.max(0,(bounds.bottom-base)/type.size);
        Object.assign(atom.dataset,{widthEm:bounds.width/type.size,heightEm:height,depthEm:Math.min(height,depth)});
        inner.style.cssText="position:absolute;top:0;left:0;white-space:nowrap;line-height:normal";inner.className="dr-typeset-math";
        atom.append(inner);
      } else atom.replaceWith(math);
      measure.remove();
    }
    for (const atom of fragment.querySelectorAll(".dr-parallel-atom")) {
      const w=Number(atom.dataset.widthEm),h=Number(atom.dataset.heightEm),d=Number(atom.dataset.depthEm);
      const factor=Math.min(1,ascent/(Math.max(.001,h-d)*type.size),(type.step-ascent)/(Math.max(.001,d)*type.size));
      Object.assign(atom.dataset,{widthEm:w*factor,heightEm:h*factor,depthEm:d*factor});
      Object.assign(atom.style,{width:w*factor+"em",height:h*factor+"em",verticalAlign:-d*factor+"em"});
      if (atom.firstChild?.classList?.contains("dr-typeset-math")) atom.firstChild.style.fontSize=factor+"em";
    }
  }

  function fitMath(box,fragment,type,scale=1) {
    const size=type.size*scale, step=type.step*scale;
    inlineMath(box,fragment,{size,step},.84*size+.24*(step-size));
  }

  function markOverflow(box) {
    box.dataset.overflow="true"; box.tabIndex=0;
    box.title=DeepRead.bilingual("译文较长，可在段内滚动","Scroll within this paragraph for its full translation");
  }

  function draw(box, unit, fragment, sourceSize, type = null, continuationInset = null) {
    const doc = box.ownerDocument,
      api = engine(),
      original = type?.size || Math.max(1, sourceSize);
    const scale=unit.size>0 ? sourceSize/unit.size : 1;
    let width=parseFloat(box.style.width);
    if (type && unit.justified && Number.isFinite(unit.columnRight))
      width=Math.min(width,(unit.columnRight-unit.rect[0])*scale);
    const height = parseFloat(box.style.height);
    // Keep the source's scientific-unit abbreviation in narrow diagram
    // legends. Numeric placeholders and the translated explanatory sentence
    // remain untouched; this rendition applies only to the printed label.
    const duration = unit.verifiedLabel && !type && /[~≈∼]\s*\d+(?:\.\d+)?\s*(ms|min|s|h)\b/iu.exec(unit.source);
    if (duration) {
      const measure = h(doc,"span");
      measure.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font-size:"+original+"px";
      measure.textContent=fragment.textContent;
      box.append(measure);
      const crowded=measure.offsetWidth > width;
      measure.remove();
      if (crowded) {
        const short=duration[1].toLowerCase();
        const names={min:/(?:分钟|分鐘)(?=\s*[）)]|$)/gu,ms:/毫秒(?=\s*[）)]|$)/gu,
          s:/秒(?=\s*[）)]|$)/gu,h:/(?:小时|小時)(?=\s*[）)]|$)/gu};
        const walker=doc.createTreeWalker(fragment,4);
        for (let text=walker.nextNode(); text; text=walker.nextNode()) {
          text.nodeValue=text.nodeValue.replace(/[（(]\s*(?:大约|大約|约|約)\s*/u,"(~")
            .replace(names[short],short).replace(/\s*）/gu,")");
        }
      }
    }
    const ascent = type ? .84 * original + .24 * (type.step - original) : 0;
    if (type) {
      DeepRead.PaperStyles.apply(box,type);
      if (continuationInset === null) inlineMath(box, fragment, type, ascent);
      for (const number of fragment.querySelectorAll(".dr-parallel-heading-number")) {
        number.style.width="";number.after("\u2002");
      }
      if (type.weight===700) {
        for (const mark of fragment.querySelectorAll("em,i")) if (!mark.closest("[role=math]")) mark.replaceWith(...mark.childNodes);
      }
    }
    const style = doc.defaultView.getComputedStyle(box);
    const simple =
      (!type || fragment.querySelectorAll("p").length<2) &&
      ![...fragment.querySelectorAll("*")].some(
        (el) =>
          !el.closest(".dr-parallel-atom") && !["p", "span", "a", "strong", "em", "b", "i"].includes(el.localName)
      ) && !/[\uFFFC\u2028\n]/.test(fragment.textContent.trim());
    const content = h(doc, "div");
    content.className = "dr-parallel-copy";
    let marker;
    // A printed subfigure tag can already be the first protected math object
    // in an older translation. Leave that single tag at the source indent.
    const token=unit.marker && unit.tokens?.[0];
    const normMarker=value=>String(value || "").normalize("NFKC").replace(/^\(/u,"").trim();
    const hasPrintedTag=token && /^\(?[A-Za-z0-9]{1,3}\)$/u.test(token.display) &&
      normMarker(token.display)===normMarker(unit.marker) &&
      unit.translation?.trimStart().replace(/^\*+/u,"").startsWith(token.id);
    if (unit.marker && !unit.outsideMarker && !(type && hasPrintedTag)) {
      marker = h(doc, "span");
      marker.className = "dr-parallel-marker";
      marker.textContent = unit.marker;
      if (unit.markerRect && !type) marker.style.opacity = "0";
      box.append(marker);
    }
    box.append(content);
    const markerInset = marker ? (unit.markerIndent ?? (unit.hanging || 1.2)) * original : 0;
    const nextInset = unit.marker && !unit.outsideMarker
      ? (unit.hanging || unit.markerIndent || 1.2) * original
      : unit.role === "ref_text"
        ? unit.hanging * original
        : 0;
    const firstInset = continuationInset ?? (unit.marker ? markerInset : type?.role==="body" && unit.matched && unit.direction[0]>.99
      ? Math.max(0,unit.rects[0][0]-unit.rect[0])*scale : (unit.indent || 0)*original);
    const sourceLines = unit.rects?.length || 1;
    let headingSize = original;
    if (!type && unit.documentTitle && unit.titleInsets && simple && /^zh(?:-|$)/i.test(box.lang)) {
      const measured = h(doc, "span");
      measured.className = "dr-parallel-line-ink";
      measured.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font-size:" + original + "px";
      measured.append(fragment.cloneNode(true));
      box.append(measured);
      const advance = measured.offsetWidth;
      measured.remove();
      const sourceAdvance = (unit.rects.reduce((sum, r) => sum + r[2] - r[0], 0) * original) / unit.size;
      if (advance > 0)
        headingSize =
          original *
          Math.max(
            1,
            Math.min(
              sourceLines > 1 ? 1.36 : 1.1,
              (0.93 * sourceAdvance) / advance,
              height / (sourceLines === 1 ? 0.96 : 1 + (sourceLines - 1) * 1.17) / original
            )
          );
    }
    if (!type && (unit.title || unit.centered || unit.flushRight) && simple && sourceLines === 1) {
      const line = h(doc, "div"),
        ink = h(doc, "span");
      line.className = "dr-parallel-line";
      ink.className = "dr-parallel-line-ink";
      line.style.paddingInlineStart = firstInset + "px";
      line.append(ink);
      ink.append(fragment);
      content.append(line);
      const number = ink.querySelector(".dr-parallel-heading-number");
      if (number?.nextSibling?.nodeType === 3)
        number.nextSibling.nodeValue = number.nextSibling.nodeValue.trimStart();
      box.style.fontSize = headingSize + "px";
      box.style.lineHeight = height + "px";
      // One line of Latin headings often has a glyph box shorter than its em.
      // Keep its actual font size and number-to-title gap when the title fits.
      if (ink.offsetWidth + firstInset <= width + 0.5) {
        if (unit.title) box.classList.add("dr-parallel-heading");
        if (unit.flushRight) line.style.textAlign = "right";
        else if (unit.centered) line.style.textAlign = "center";
        return;
      }
      if (number) {
        number.classList.remove("dr-parallel-heading-number");
        number.after(" ");
      }
      fragment.append(...ink.childNodes);
      content.replaceChildren();
    }
    const material = simple ? preparedRuns(doc, fragment, unit, style) : null;
    if (!simple) content.append(fragment);
    const sentences = material && continuationInset === null
      ? DeepRead.ParallelSentences.translated(unit, material.prepared.text) : null;
    const cjkBody =
      !unit.title && !unit.caption && /\p{Script=Han}/u.test(material?.prepared.text || content.textContent);
    const chinese = /^zh(?:-|$)/iu.test(box.lang) && /\p{Script=Han}/u.test(material?.prepared.text || content.textContent);
    const justify = !unit.centered && unit.justified && chinese &&
      (!type || ["body","list","figureCaption","tableCaption","algorithmCaption"].includes(type.role));
    const titleBreaks = titleWords && chinese && unit.title && material
      ? wordBreaks(material.prepared, api.TextLinebreak, firstInset > 0 || nextInset > 0) : null;
    const owner = unit.context?.findIndex(text=>text.trim()===unit.source.trim()) ?? -1;
    const continues = justify && (unit.after || (owner>=0 && owner+1<unit.context.length)) &&
      Math.abs(unit.rects.at(-1)[2]-unit.columnRight)<=unit.size*.3;
    const sourcePitch = Math.min(
      1.5,
      Math.max(1.05, (unit.caption || unit.title ? unit.pitch : unit.bodyPitch) || 1.2)
    );
    // Keep the common baseline grid while matching the text size of a printed
    // column. A shorter translation leaves space at the end of its source frame.
    const bodyScale = /^zh(?:-|$)/i.test(box.lang) ? 1.02 : 1.12;
    const preferredSize = cjkBody ? original * bodyScale : headingSize;
    const standardStep = Math.max(
      original * (cjkBody ? Math.max(sourcePitch, 1.5) : sourcePitch),
      unit.documentTitle ? headingSize * 1.17 : 0
    );
    // Tight frames have one second, shared baseline step. Font fitting never
    // redistributes leftover height across an individual paragraph.
    const compactStep = Math.min(standardStep, original * Math.max(1.14, sourcePitch));

    let dimensions;
    function paint(size, requestedStep) {
      box.style.fontSize = size + "px";
      box.style.lineHeight = requestedStep + "px";
      if (!material) {
        content.style.paddingInlineStart = nextInset + "px";
        content.style.textIndent = firstInset - nextInset + "px";
        if (justify) {content.style.textAlign="justify";content.style.textAlignLast="start";}
        const natural=content.offsetHeight;
        dimensions={height:natural,inkHeight:natural,wide:content.scrollWidth>width+1};
        return !dimensions.wide && natural<=height+.5;
      }

      let measureWidth = width, rows = [], gaps = [], excess = 0;
      const options = { indent: firstInset, hang: nextInset,
        ...(justify && type?.role === "body" ? { balance: { trigger: .08 } } : {}) };
      for (let pass = 0; pass < (type ? 8 : 4); pass++) {
        // Break at the printable width using the translated glyph advances.
        // The source provides the frame, while the translation determines the row count.
        let { lines } = api.TextLinebreak.layout(material.prepared, size, measureWidth, options);
        let usedWidth = measureWidth;
        // Keep the two-line title silhouette when the Chinese title almost
        // fills the frame. Leave enough on the second line to read as a phrase.
        if (chinese && type?.role === "documentTitle" && unit.printedTitleSize && unit.centered &&
            sourceLines === 2 && lines.length === 1 && lines[0].width >= width * .8 &&
            lines[0].width >= size * 13) {
          const narrower = lines[0].width - size * 2.75;
          const wrapped = api.TextLinebreak.layout(material.prepared, size, narrower, options);
          if (wrapped.lines.length === 2) {
            lines = wrapped.lines;
            usedWidth = narrower;
          }
        }
        if (titleBreaks && lines.some(line => titleBreaks.inside.has(line.end))) {
          const preferred = api.TextLinebreak.layout(titleBreaks.prepared, size, usedWidth, options).lines;
          if (preferred.length === lines.length && preferred.every((line, i) =>
            line.width + (i ? nextInset : 0) <= usedWidth + .5)) lines = preferred;
        }
        const printable = lines.filter(line => line.end > line.start);
        if (justify) gaps = printable.map(({ start, end }) => api.TextLinebreak.justifiableGaps(material.prepared, start, end));
        rows = printable
          .map((range, i) => {
            let end = range.end;
            while (end > range.start && /\s/u.test(material.prepared.text[end - 1])) end--;
            const row = makeLine(doc, material.runs, range.start, end, false, sentences);
            const ink = row.firstChild;
            const startsReference = type?.role === "reference" &&
              material.prepared.text[range.start - 1] === api.TextLinebreak.LINE_SEPARATOR;
            ink.style.left = (i === 0 ? firstInset : startsReference ? 0 : nextInset) + "px";
            row.classList.add("dr-parallel-grid-line");
            // A zero-height inline box exposes the actual Gecko baseline, even
            // when an adjacent original formula has an unusually tall exponent.
            const probe = h(doc, "span");
            probe.className = "dr-parallel-baseline";
            probe.setAttribute("aria-hidden", "true");
            ink.prepend(probe);
            return row;
          });
        content.replaceChildren(...rows);
        excess = Math.max(
          0,
          ...rows.map(row => row.firstChild.offsetWidth + parseFloat(row.firstChild.style.left) - width)
        );
        if (excess <= 0.6 || !rows.length || measureWidth <= width * 0.7) break;
        measureWidth = Math.max(width * 0.7, measureWidth - excess - (type ? Math.max(size*.5,1) : 1));
      }
      const extents = rows.map((row) => {
        let above = size * 0.84,
          below = size * 0.14;
        for (const atom of row.querySelectorAll(".dr-parallel-atom")) {
          const depth = Number(atom.dataset.depthEm),
            height = Number(atom.dataset.heightEm);
          above = Math.max(above, (height - depth) * size);
          below = Math.max(below, depth * size);
        }
        return { above, below };
      });
      const first = type ? ascent : extents[0]?.above || 0,
        last = extents.at(-1)?.below || 0;
      // Extra clearance is needed only when two consecutive lines really have
      // protruding ink. Apply it to the entire block so all baselines stay even.
      let step = requestedStep;
      if (!type) for (let i = 1; i < extents.length; i++) step = Math.max(step, extents[i - 1].below + extents[i].above);
      const occupied = first + Math.max(0, rows.length - 1) * step + last;
      if (justify) justifyChinese(content, width, firstInset, nextInset, continues, size, gaps);
      const baselines = rows.map((row) => {
        const ink = row.firstChild,
          probe = ink.firstChild;
        // offsetTop rounds to whole CSS pixels and creates a visible step
        // after zooming. Gecko's local coordinates retain fractional baselines.
        return probe.getBoxQuads({ relativeTo: ink })[0].p1.y;
      });
      rows.forEach((row, i) => {
        row.style.height = (i + 1 === rows.length ? first + last : step) + "px";
        row.firstChild.style.top = first - baselines[i] + "px";
        if (unit.flushRight) row.firstChild.style.left = Math.max(0, width - row.firstChild.offsetWidth) + "px";
        else if (unit.centered) row.firstChild.style.left = Math.max(0, (width - row.firstChild.offsetWidth) / 2) + "px";
      });
      // Changing leading doesn't change shaping or line breaks. Paragraphs in
      // the same source column can share a baseline grid without remeasuring.
      const setLeading = (newStep) => {
        for (let i = 0; i < rows.length - 1; i++) rows[i].style.height = newStep + "px";
        box.style.lineHeight = newStep + "px";
      };
      dimensions={height:rows.length*step,inkHeight:occupied,firstBaseline:first,wide:excess>1,excess,step,setLeading,
        lines:rows.map((row,i)=>({left:i===0 && marker ? 0 : parseFloat(row.firstChild.style.left)||0,
          top:i*step+first-extents[i].above,width:row.firstChild.offsetWidth+(i===0 && marker ? firstInset : 0),
          height:extents[i].above+extents[i].below}))};
      return !dimensions.wide && occupied<=height+.4;
    }
    if (type) {
      // Both fragments retain the original styled runs and link indices. Lay
      // them out in hidden siblings first; the caller commits only a pair
      // whose complete visible rows fit both physical columns.
      const inlineNumber=type.role==="list" && /^\(\d+\)$/u.test(unit.marker || "");
      const prose = material && ((type.role==="body" && !unit.marker) || inlineNumber) && continuationInset===null ? {
        text:material.prepared.text,
        part(start,end,inset,columnWidth,step) {
          const block=box.cloneNode(false);
          block.style.visibility="hidden";
          block.style.width=columnWidth+"px";
          block.dataset.flowFragment="true";
          box.before(block);
          try {
            const fragment=doc.createDocumentFragment();
            const ink=makeLine(doc,material.runs,start,end,true).firstChild;
            fragment.append(...ink.childNodes);
            if (!start && marker) fragment.prepend(doc.createTextNode(marker.textContent+" "));
            const template={...unit,marker:"",after:null,context:[],columnRight:undefined};
            const metrics=draw(block,template,fragment,sourceSize,{...type,step},inset);
            return {block,metrics};
          } catch (error) {
            block.remove();
            throw error;
          }
        }
      } : null;
      const naturalWidth = sourceLines === 1 && material && ["heading", "subheading"].includes(type.role)
        ? api.TextLinebreak.layout(material.prepared,type.size,Infinity,{indent:firstInset}).lines[0]?.width
        : undefined;
      const rewrap=(newWidth, step=type.step)=>{
        width=newWidth;box.style.width=width+"px";
        paint(type.size,step);
        return {...dimensions,rewrap,prose,naturalWidth};
      };
      return rewrap(width);
    }
    let fits = paint(preferredSize, standardStep);
    if (!fits && cjkBody && paint(original, standardStep)) {
      const chosen = api.FitModelParts.rects.gallopingGrow(
        original,
        preferredSize,
        0.125,
        (v) => !paint(v, standardStep)
      ).value;
      fits = paint(chosen, standardStep);
    }
    if (!fits) {
      const floor = unit.verifiedLabel ? original * 0.78 : Math.max(original * 0.82, Math.min(original, 7));
      fits = paint(preferredSize, compactStep);
      if (!fits) {
        const minFits = paint(floor, compactStep);
        const chosen = minFits
          ? api.FitModelParts.rects.gallopingGrow(floor, preferredSize, 0.125, (v) => !paint(v, compactStep)).value
          : floor;
        fits = paint(chosen, compactStep);
        if (!fits && unit.verifiedLabel && sourceLines === 1 && material && !material.runs.some(r => r.node) &&
            dimensions.lines?.length > 1) {
          // A label such as “基础版” can miss its original cell by one glyph
          // bearing. Condense a single printable line by at most 12%, leaving
          // the table rules, numbers and visible cell boundary in place.
          const cellWidth = width;
          width = cellWidth*1.35+chosen;
          fits = paint(chosen,compactStep) && dimensions.lines?.length === 1;
          const span = content.firstElementChild?.firstElementChild;
          const ratio = fits ? Math.min(1,cellWidth/(span.offsetWidth+firstInset)) : 0;
          fits = ratio >= .88;
          if (fits) {
            if (unit.flushRight || unit.centered) {
              const room = cellWidth/ratio-span.offsetWidth;
              span.style.left = Math.max(0,unit.flushRight ? room : room/2)+"px";
            }
            content.style.transformOrigin = "left top";
            content.style.transform = "scaleX("+ratio+")";
          } else {
            width = cellWidth;
            paint(chosen,compactStep);
          }
        }
      }
    }
    if (!fits) markOverflow(box);
  }
  DeepRead.ParallelTypeset = { engine, draw, fitMath, markOverflow };
})();
