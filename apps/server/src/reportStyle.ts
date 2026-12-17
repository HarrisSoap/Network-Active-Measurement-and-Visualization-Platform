export const reportStyle = `
*{box-sizing:border-box}
body{margin:0;color:#172b47;background:#eef3f9;font:12px/1.6 "Segoe UI","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
main{width:min(100%,810px);margin:28px auto;padding:44px 56px;background:white}
.mast,.row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.mast{color:#1956ce;padding-bottom:12px;border-bottom:3px solid #235ee3;font-size:15px;font-weight:700}
.mast span+span{font:600 13px Consolas,monospace;letter-spacing:1.2px}
h1{font-size:24px;line-height:1.36;margin:16px 0 6px}
.meta{color:#52657e;margin-bottom:16px;line-height:1.8}
section{border:1px solid #dbe4ee;border-left:4px solid var(--accent);padding:11px 16px;margin:11px 0;border-radius:8px;break-inside:avoid}
.row b,strong,h2,.plot{color:var(--accent)}
.row b{font-size:15px}
.row strong{margin-left:auto}
.body{margin:5px 0}
.body>div:first-child{flex:1}
h2{margin:0 0 2px;line-height:1.3;font-size:20px}
small,footer{color:#596d85;font-size:11px}
.plot{width:245px;text-align:right}
svg{display:block}
h3{font-size:15px;margin:16px 0 6px;break-after:avoid}
p{margin:5px 0;break-inside:avoid}
.notes{color:#455972}
.warning{background:#fff6e8;border-radius:5px;padding:7px 11px;color:#884b0a}
table{width:100%;border-collapse:collapse;font-size:11px}
th,td{padding:5px 7px;text-align:left;border-bottom:1px solid #e3eaf2}
th{background:#eaf1fd;color:#20477b;white-space:nowrap}
tr{break-inside:avoid}
footer{border-top:1px solid #dae3ed;margin-top:19px;padding-top:10px;break-before:avoid}
@media screen and (max-width:650px){main{margin:0;padding:18px}.row{flex-wrap:wrap}.body{display:block}.plot{margin:8px auto;width:100%}article{overflow-x:auto}}
@media print{body{background:white;print-color-adjust:exact;-webkit-print-color-adjust:exact}main{width:auto;padding:0;margin:0}.appendix{break-before:page}.appendix h3:first-child{margin-top:0}}
`
