import { Store } from './store.ts'
const store = new Store()
console.log('数据库已初始化。授权目标数量', store.targets().length)
store.db.close()
