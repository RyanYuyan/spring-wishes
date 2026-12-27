/*
 * 春节寄语 · 红包储藏阁配置
 * 做什么：给 room.html 提供 Supabase 项目地址和 anon key（浏览器端只用 anon key + RLS）。
 * 怎么填：
 *   1. Supabase 控制台 → Project Settings → API；
 *   2. 把 Project URL 和 anon public key 填到下面的字符串里；
 *   3. 也可以不改文件，用 room.html?supabase=https://xxx.supabase.co&anon=<anon key> 临时试用。
 * 注意：anon key 本来就是公开的，但仍不要把 service_role key 或任何机密写进仓库。
 * 留空时储藏阁页会显示配置提示，不会假装能用；index.html 的静态单条红包不受影响。
 */
window.SPRING_WISHES_SUPABASE = {
  url: 'https://iqcklqrnyzljqeupnpmc.supabase.co',
  anonKey: 'sb_publishable_4JYN_7rlboumOlJGCfStQA_SoJv_z_z',
};
