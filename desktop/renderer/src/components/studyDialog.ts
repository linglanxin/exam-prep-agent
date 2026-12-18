// Chromium handles modal focus trapping, Escape, and return to the trigger.
export function studyDialog(title:string, message:string, action:string, initial?:string) {
  return new Promise<string|null>(resolve=>{
    const dialog=document.createElement("dialog");
    dialog.className="study-dialog";
    dialog.setAttribute("aria-label",title);
    const form=document.createElement("form");
    form.method="dialog";
    form.className="space-y-4";
    const heading=document.createElement("h2");
    heading.className="font-serif text-lg font-semibold text-ink-900";
    heading.textContent=title;
    const details=document.createElement("p");
    details.className="whitespace-pre-wrap break-words text-sm text-ink-600";
    details.textContent=message;
    form.append(heading,details);
    const field=document.createElement("input");
    if(initial!==undefined) {
      field.className="input w-full";
      field.value=initial;
      field.maxLength=60;
      field.setAttribute("aria-label",title);
      field.required=true;
      form.append(field);
    }
    const footer=document.createElement("div");
    footer.className="flex justify-end gap-2";
    const cancel=document.createElement("button");
    cancel.type="button";
    cancel.className="btn-secondary btn-sm";
    cancel.textContent="取消";
    cancel.onclick=()=>dialog.close();
    const accept=document.createElement("button");
    accept.type="submit";
    accept.className="btn-primary btn-sm";
    accept.textContent=action;
    accept.value="ok";
    footer.append(cancel,accept);
    form.append(footer);
    dialog.append(form);
    document.body.append(dialog);
    dialog.onclose=()=>{
      dialog.remove();
      resolve(dialog.returnValue==="ok" ? (initial===undefined ? "ok" : field.value.trim()) : null);
    };
    dialog.showModal();
    if(initial!==undefined) field.select();
    else cancel.focus();
  });
}
