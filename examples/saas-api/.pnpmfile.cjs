// Temporary, until the @shipstack-ai packages are on npm. When `pnpm local:install` has packed
// your local clones into .tarballs/, install those instead of the registry versions.
// package.json is not changed. Delete this file and scripts/local-install.sh after the release.
const { existsSync } = require('node:fs');
const { join } = require('node:path');

function readPackage(pkg) {
  if (pkg.name !== 'shipstack-example-saas-api') return pkg;
  for (const name of Object.keys(pkg.dependencies)) {
    if (!name.startsWith('@shipstack-ai/')) continue;
    const file = join(__dirname, '.tarballs', `${name.split('/')[1]}.tgz`);
    if (existsSync(file)) pkg.dependencies[name] = `file:${file}`;
  }
  return pkg;
}

module.exports = { hooks: { readPackage } };
