// 本地 Parcel Namer：给带哈希的产物起与检出目录无关的稳定名字。
//
// 默认 namer 给“共享 bundle”起名时，会从入口资源一路向上找目录名，遇到
// index/src/lib 这类常见名就跳过，最后落到项目根目录名上，于是
// jenkins-book-corner-release-42 这样的检出目录名会进入文件名，并且让
// 哈希随绝对路径变化。这里只接管带哈希的 js/css bundle：入口资源所在文件
// 的基本名（如 list、style、book、reviews）加上 Parcel 的内容哈希，
// 没有入口资源的共享 bundle 用 shared。
//
// 返回 null 时 Parcel 会落到 .parcelrc 里后面的默认 namer，因此 HTML 等
// needsStableName 的产物保持原有命名。
const { Namer } = require('@parcel/plugin');

module.exports = new Namer({
  name({ bundle }) {
    if (bundle.type !== 'js' && bundle.type !== 'css') {
      return null;
    }
    if (bundle.needsStableName) {
      return null;
    }
    const mainEntry = bundle.getMainEntry();
    const base = mainEntry
      ? mainEntry.filePath.split(/[\\/]/).pop().replace(/\.[^.]+$/, '')
      : 'shared';
    return `${base}.${bundle.hashReference}.${bundle.type}`;
  },
});
