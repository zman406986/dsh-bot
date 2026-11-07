
























export const TOOLVIEW_CLASS = "multitask-dispatcher-toolview";





export const TOOLVIEW_CSS = `
.${TOOLVIEW_CLASS}{display:flex;flex-direction:column;gap:3px;min-width:0}
.${TOOLVIEW_CLASS}__body{display:flex;flex-direction:column;gap:3px;min-width:0}
.${TOOLVIEW_CLASS}__primary{font-weight:500;min-width:0;overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__facts{min-width:0;opacity:.75;overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__rows{display:flex;flex-direction:column;gap:4px;margin:2px 0 0;padding:0;list-style:none;min-width:0}
.${TOOLVIEW_CLASS}__row{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px;min-width:0}
.${TOOLVIEW_CLASS}__row-title{font-weight:500;min-width:0;overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__row-status{flex:none;color:var(--dsw-alias-label-tertiary)}
.${TOOLVIEW_CLASS}__row-facts{min-width:0;opacity:.75;overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__row-activity{flex-basis:100%;min-width:0;opacity:.7;overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__row-ref{flex:none;margin-left:auto;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__details{font-size:11px;opacity:.75;min-width:0}
.${TOOLVIEW_CLASS}__details > summary{cursor:pointer;color:var(--dsw-alias-label-tertiary)}
.${TOOLVIEW_CLASS}__details dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 8px;margin:3px 0 0}
.${TOOLVIEW_CLASS}__details dt{color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.${TOOLVIEW_CLASS}__details dd{margin:0;min-width:0;overflow-wrap:anywhere}
.${TOOLVIEW_CLASS}__degraded{opacity:.6}
`;
