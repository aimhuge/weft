// Weft's data folder: ~/.weft, or WEFT_DATA when a test or a second profile sets it.
const os = require("node:os");
const path = require("node:path");

function dataDir() {
  return process.env.WEFT_DATA || path.join(os.homedir(), ".weft");
}

module.exports = { dataDir };
