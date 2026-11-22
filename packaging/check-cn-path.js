const fs = require("fs");
const p = "C:\\" + String.fromCharCode(0x6d4b, 0x8bd5);
console.log(JSON.stringify(p), fs.existsSync(p));
if (fs.existsSync(p)) console.log(fs.readdirSync(p).slice(0, 5));
