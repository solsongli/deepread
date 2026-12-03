/* Local translation review for the facing-page reader. AGPL-3.0-or-later */
(function () {
  const tr = (zh, en) => DeepRead.bilingual(zh, en);

  function open(reader) {
    const page=reader.page, doc=reader.doc;
    if (!page?.units || page.busy || reader.book || reader.exportJob || reader.reviewDialog) return;
    const el = (tag,props,...children) => DeepRead.util.h(doc,tag,props,...children);
    const units = page.units.filter(unit => unit.translation && !unit.verbatim && page.fingerprint);
    const title = tr(`校译第 ${page.index+1} 页`, `Review page ${page.index+1}`);
    const dialog = reader.reviewDialog = el("dialog",{class:"dr-translation-options dr-translation-review","aria-label":title});
    const heading = el("h2",{},title);
    const status = el("p",{class:"dr-options-status",role:"status"});
    const view = el("fieldset",{hidden:!units.length});
    const picker = el("select",{name:"passage"});
    for (const [i,unit] of units.entries()) {
      const source = unit.source.trim();
      picker.append(el("option",{value:i},`${i+1} · ${source.slice(0,64)}${source.length>64 ? "…" : ""}`));
    }
    const marked = reader.native?.marked;
    if (marked && reader.target.stage.contains(marked)) {
      const i = units.indexOf(page.units[Number(marked.dataset.sourceUnit)]);
      if (i >= 0) picker.value = String(i);
    }
    const source = el("blockquote",{class:"dr-review-original"});
    const draft = el("textarea",{name:"translation",rows:"6",lang:page.language});
    const tokens = el("p",{class:"dr-review-tokens"});
    const undo = el("button",{type:"button",name:"undo"},tr("撤销上次校译", "Undo last edit"));
    const save = el("button",{type:"button",name:"save-translation"},tr("保存并重排", "Save and reflow"));
    view.append(
      el("label",{class:"dr-export-field"},tr("段落", "Passage"),picker),source,
      el("label",{class:"dr-review-draft"},tr("译文", "Translation"),draft),tokens,
      el("div",{class:"dr-review-actions"},undo,save)
    );

    function populatePassage() {
      const unit = units[Number(picker.value)];
      if (!unit) return;
      source.textContent = unit.source;
      draft.value = unit.translation;
      undo.disabled = !unit.revisions?.length;
      tokens.hidden = !unit.tokens?.length;
      tokens.textContent = unit.tokens?.length ? tr("请保留下列标记。", "Keep these protected markers. ") +
        unit.tokens.map(token => `${token.id} ${token.display}`).join(" · ") : "";
      save.disabled = true;
    }
    picker.addEventListener("change",populatePassage);
    draft.addEventListener("input",() => {
      save.disabled = !draft.value.trim() || draft.value.trim() === units[Number(picker.value)]?.translation;
    });
    async function revise(restore) {
      view.disabled = true;
      try {
        await reader.reviseTranslation(page,units[Number(picker.value)],draft.value,restore);
        populatePassage();
        status.textContent = restore ? tr("已撤销。", "Edit undone.") : tr("已保存并重排本页。", "Saved and reflowed this page.");
      } catch (error) {
        status.textContent = DeepRead.util.formatError(error);
      } finally {
        view.disabled = false;
      }
    }
    save.addEventListener("click",() => revise(false));
    undo.addEventListener("click",() => revise(true));
    populatePassage();

    const terms = DeepRead.ParallelTerms;
    const glossary = el("details",{open:!units.length});
    const list = el("select",{name:"term"});
    const original = el("input",{name:"term-source",type:"text"});
    const target = el("input",{name:"term-target",type:"text"});
    const add = el("button",{type:"button",name:"save-term"},tr("保存术语", "Save term"));
    const remove = el("button",{type:"button",name:"remove-term"},tr("删除术语", "Remove term"));
    function selectTerm() {
      const selected = terms.userTerms(page.language).find(entry => entry.source === list.value);
      original.value = selected?.source || "";
      target.value = selected?.target || "";
      remove.disabled = !selected;
    }
    function populateTerms(selected = "") {
      list.replaceChildren(el("option",{value:""},tr("新术语", "New term")),...terms.userTerms(page.language)
        .map(entry => el("option",{value:entry.source},`${entry.source} → ${entry.target}`)));
      list.value = selected;
      selectTerm();
    }
    list.addEventListener("change",selectTerm);
    add.addEventListener("click",() => {
      if (!original.value.trim() || !target.value.trim()) {
        status.textContent = tr("请填写原词和译法。", "Enter both the source term and its translation.");
        return;
      }
      try {
        const key = original.value.trim().replace(/\s+/gu," ");
        terms.setUserTerm(page.language,key,target.value,list.value || key);
        populateTerms(key);
        status.textContent = tr("已保存术语，之后的翻译会优先使用。", "Saved. Future translations will prefer this term.");
      } catch (error) {
        status.textContent = DeepRead.util.formatError(error);
      }
    });
    remove.addEventListener("click",() => {
      terms.setUserTerm(page.language,list.value,"");
      populateTerms();
      status.textContent = tr("已删除术语。", "Term removed.");
    });
    glossary.append(el("summary",{},tr("术语表", "Glossary")),el("fieldset",{},
      el("label",{class:"dr-export-field"},tr("本译文语言的术语", "Terms for this target language"),list),
      el("label",{class:"dr-export-field"},tr("原词", "Source term"),original),
      el("label",{class:"dr-export-field"},tr("译法", "Preferred translation"),target),
      el("div",{class:"dr-review-actions"},remove,add)));
    populateTerms();

    dialog.append(heading,view,glossary,status,el("button",{type:"button",onclick:() => dialog.close()},tr("关闭", "Close")));
    dialog.addEventListener("close",() => {
      dialog.remove();
      if (reader.reviewDialog === dialog) reader.reviewDialog = null;
      if (reader.root) reader.exportControl.focus({preventScroll:true});
    },{once:true});
    reader.root.append(dialog);
    dialog.showModal();
    (units.length ? picker : original).focus();
  }

  DeepRead.TranslationReview = { open };
})();
