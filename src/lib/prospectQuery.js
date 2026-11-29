export function buildSearchQuery({query='',examples=[],states=[],minEmployees='',maxEmployees='',excludeKeywords='',override=''}={}) {
  if(String(override).trim())return String(override).trim();
  return [String(query).trim(),examples.length?`Find companies similar to: ${examples.map(x=>`${x.name||x.company||''}${x.website?` (${x.website})`:''}`).filter(Boolean).join('; ')}.`:'',states.length?`Locations: ${states.join(', ')}.`:'',minEmployees||maxEmployees?`Company size: ${minEmployees||'any'}–${maxEmployees||'any'} employees.`:'',String(excludeKeywords).trim()?`Exclude companies associated with: ${String(excludeKeywords).trim()}.`:'' ].filter(Boolean).join('\n');
}
export function assembleSearchInput(form={}) {
  const states=(form.states||[]).filter(Boolean);
  const criteria=(form.criteria||[]).map(value=>String(value).trim()).filter(Boolean).slice(0,states.length?4:5);
  if(states.length)criteria.push(`Headquartered in or operates a location in one of these US states: ${states.join(', ')}`);
  return {query:buildSearchQuery(form),criteria};
}
