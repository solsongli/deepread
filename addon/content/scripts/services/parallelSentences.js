/* Sentence ranges for matching the original PDF to its rendered translation.
 * License: AGPL-3.0-or-later */
(function () {
  const segmenter = typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("en", { granularity: "sentence" }) : null;
  const placeholder = /⟦D+\d+⟧/gu;

  function ranges(text) {
    // The PDF text layer contains physical line breaks. Suppress only
    // punctuation inside abbreviations and links, retaining glyph offsets.
    const probe = text.replace(/[\r\n\u2028\u2029*]/gu, " ")
      .replace(/\b(?:e\.g\.|i\.e\.|(?:et\s+al|figs?|eqs?|secs?|refs?|dr|mr|no|vol|pp|cf)\.)/giu,
        match => match.replace(/\./g, "·"))
      .replace(/(?:https?:\/\/|www\.)[^\s。！？；<>"”]+/giu,
        match => match.replace(/[.!?](?=[\w/%#?&=-])/g, "·"))
      .replace(/(?<=\d)\.(?=\d)/gu, "·");
    const chunks = segmenter ? segmenter.segment(probe)
      : Array.from(probe.matchAll(/[^.!?。！？]+(?:[.!?。！？]+[”’"'）)\]]*|$)/gu),
        match => ({ index: match.index, segment: match[0] }));
    const result = [];
    for (const { index, segment } of chunks) {
      if (/[\p{L}\p{N}\uFFFC]/u.test(segment))
        result.push({ start: index, end: index + segment.length });
    }
    return result;
  }

  function translated(unit, rendered) {
    const count = unit.sentenceRects?.length || 0;
    if (count < 2) return null;
    const source = ranges(unit.modelText), target = ranges(unit.translation), visible = ranges(rendered);
    if (source.length !== count || target.length !== count || visible.length !== count) return null;
    const markers = (text, span) => (text.slice(span.start, span.end).match(placeholder) || []).sort().join("");
    for (let i = 0; i < count; i++) {
      if (markers(unit.modelText, source[i]) !== markers(unit.translation, target[i])) return null;
    }
    return visible;
  }

  DeepRead.ParallelSentences = { ranges, translated };
})();
