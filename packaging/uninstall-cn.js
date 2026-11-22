const { spawnSync } = require("child_process");
const dir = "C:\\" + String.fromCharCode(0x6d4b, 0x8bd5);
const exe = dir + "\\unins000.exe";
const r = spawnSync(exe, ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"], { windowsHide: true });
console.log("status", r.status, "error", r.error && r.error.message);
console.log("exists", require("fs").existsSync(dir));
