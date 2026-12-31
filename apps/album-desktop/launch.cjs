const { spawn } = require('node:child_process');
const path = require('node:path');
// Support the existing workspace install before the next pnpm install.
function dependency(name) {
  return require(require.resolve(name, { paths: [__dirname, path.join(__dirname, '../retouch-desktop')] }));
}
module.exports = dependency;
if (require.main === module) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  spawn(dependency('electron'), [__dirname], { stdio: 'inherit', env })
    .on('exit', code => { process.exitCode = code ?? 1; });
}
