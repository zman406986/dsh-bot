
































export const TOOLVIEW_CLASS = "multitask-dispatcher-toolview";





export const TOOLVIEW_CSS = `
.${TOOLVIEW_CLASS}{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px;min-width:0}
.${TOOLVIEW_CLASS}__field{display:flex;align-items:baseline;gap:6px;min-width:0}
.${TOOLVIEW_CLASS}__field-label{flex:none;color:var(--dsw-alias-label-tertiary)}
.${TOOLVIEW_CLASS}__field-value{min-width:0;overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__sep{flex:none;width:2px;height:2px;border-radius:1px;background:var(--dsw-alias-label-caption)}
.${TOOLVIEW_CLASS}__rows{flex-basis:100%;display:flex;flex-direction:column;gap:3px;margin:2px 0 0;padding:0;list-style:none;min-width:0}
.${TOOLVIEW_CLASS}__row{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px;min-width:0}
.${TOOLVIEW_CLASS}__row-id{flex:none;overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__row-title{min-width:0;overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__row-status{flex:none;color:var(--dsw-alias-label-tertiary)}
.${TOOLVIEW_CLASS}__row-activity{min-width:0;opacity:.75;overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__degraded{opacity:.6}
`;
