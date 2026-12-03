// A child process: writes what it was given in ATLARA_API_KEY to the file named. Only fake values are used.
require("node:fs").writeFileSync(process.argv[2], process.env.ATLARA_API_KEY || "none")
