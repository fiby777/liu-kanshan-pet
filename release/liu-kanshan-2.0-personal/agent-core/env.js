/**
 * 环境变量加载。
 *
 * 单独成文件的原因：ESM 的静态 import 会先执行被导入模块，
 * 所以 server.js 只要把 "./env.js" 放在第一行，dotenv 就会在
 * config.js 读取 process.env 之前完成加载。
 *
 * quiet: true 关闭 dotenv 自身的提示输出，保证日志前缀干净。
 */

import dotenv from "dotenv";

dotenv.config({ quiet: true });
