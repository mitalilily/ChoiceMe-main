const fs = require('node:fs'), path = require('node:path')
const root = path.resolve(__dirname, '..')
fs.mkdirSync(path.join(root, 'dist/assets'), { recursive: true })
fs.copyFileSync(path.join(root, 'src/assets/india-post.png'), path.join(root, 'dist/assets/india-post.png'))
