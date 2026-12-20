const plain=(text:string)=>text.normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/đ/gi,'d').toLowerCase();

/** Only unconditional assent is accepted; the PMS runtime separately binds it to the delivered proposal. */
export function isCustomerAssent(text:string):boolean{
  if(text.includes('?'))return false;
  if(/^\s*👍(?:\p{Emoji_Modifier}|\uFE0F)?\s*$/u.test(text))return true;
  const value=plain(text).replace(/[.!?,:;“”"'…👍]+/gu,' ').replace(/\s+/g,' ').trim();
  return /^(?:(?:da|vang|u|uh|uhm)\s+)?(?:(?:toi|minh|em|anh|chi)\s+)?(?:xac nhan|dong y|ok|okay|oke|chot|yes|confirm|i confirm|i agree|cung duoc|duoc)(?:\s+(?:giup|cho)\s+(?:toi|minh|em|anh|chi))?(?:\s+(?:nhe|nha|a|di|nha oi)){0,3}$/.test(value)
    || /^(?:da|vang|u|uh|uhm)(?:\s+(?:a|nhe|nha)){0,2}$/.test(value);
}

/** Detect model-written pre-approval questions; only the server may render an actionable proposal. */
export function asksForConfirmation(text:string):boolean{
  const value=plain(text).replace(/[^a-z0-9\s?]/g,' ').replace(/\s+/g,' ').trim()
    .replace(/\b(?:khong|chua) can (?:ban )?(?:xac nhan|dong y|chot)(?: (?:nua|them|lai))?\b/g,'');
  return /\b(?:xin|can|vui long|hay) (?:ban )?(?:xac nhan|dong y|chot)\b/.test(value)
    || /\b(?:ban|anh|chi) (?:vui long )?(?:xac nhan|dong y|chot)\b/.test(value)
    || /\b(?:gui|nhan|bam|chon) (?:tu )?(?:xac nhan|dong y|ok|chot)\b/.test(value)
    || /\b(?:xac nhan|dong y|chot) (?:giup|minh|nhe|nha|a|de)\b/.test(value)
    || /\b(?:neu|khi) (?:ban )?dong y\b/.test(value)
    || /\b(?:ban|anh|chi) (?:co )?muon .{0,100}(?:giu cho|giu lich|dat phong|thuc hien).{0,30}(?:khong|chu)\b/.test(value);
}
