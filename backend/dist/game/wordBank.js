"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WORD_BANK = void 0;
exports.getRandomWord = getRandomWord;
exports.getRandomCandidates = getRandomCandidates;
exports.getWordPool = getWordPool;
exports.getWordHint = getWordHint;
exports.WORD_BANK = {
    easy: [
        { word: "苹果", hint: "水果", category: "食物" },
        { word: "猫", hint: "动物", category: "动物" },
        { word: "雨伞", hint: "雨具", category: "物品" },
        { word: "太阳", hint: "天体", category: "自然" },
        { word: "蛋糕", hint: "甜点", category: "食物" },
        { word: "西瓜", hint: "夏天常见水果", category: "食物" },
        { word: "香蕉", hint: "黄色水果", category: "食物" },
        { word: "小狗", hint: "汪汪叫", category: "动物" },
        { word: "兔子", hint: "长耳朵", category: "动物" },
        { word: "青蛙", hint: "会跳会呱呱", category: "动物" },
        { word: "房子", hint: "住人的地方", category: "建筑" },
        { word: "汽车", hint: "四个轮子", category: "交通" },
        { word: "飞机", hint: "在天上飞", category: "交通" },
        { word: "火车", hint: "在铁轨上跑", category: "交通" },
        { word: "书包", hint: "上学用品", category: "物品" },
        { word: "铅笔", hint: "写字工具", category: "文具" },
        { word: "月亮", hint: "晚上看见", category: "自然" },
        { word: "星星", hint: "夜空发亮", category: "自然" },
        { word: "冰淇淋", hint: "冷甜品", category: "食物" },
        { word: "汉堡", hint: "快餐", category: "食物" },
        { word: "帽子", hint: "戴在头上", category: "服饰" },
        { word: "鞋子", hint: "穿在脚上", category: "服饰" },
        { word: "眼镜", hint: "看得更清楚", category: "物品" },
        { word: "手机", hint: "打电话用", category: "科技" },
        { word: "手表", hint: "看时间", category: "物品" },
    ],
    medium: [
        { word: "独角兽", hint: "神话生物", category: "幻想" },
        { word: "潜水艇", hint: "水下交通工具", category: "科技" },
        { word: "瑜伽", hint: "运动", category: "活动" },
        { word: "金字塔", hint: "建筑", category: "地标" },
        { word: "万圣节", hint: "节日", category: "文化" },
        { word: "过山车", hint: "游乐园项目", category: "娱乐" },
        { word: "滑板", hint: "街头运动", category: "运动" },
        { word: "消防员", hint: "灭火职业", category: "职业" },
        { word: "宇航员", hint: "去太空的人", category: "职业" },
        { word: "魔术师", hint: "舞台表演", category: "职业" },
        { word: "显微镜", hint: "观察微小事物", category: "科技" },
        { word: "望远镜", hint: "看远处", category: "科技" },
        { word: "咖啡机", hint: "做饮品设备", category: "生活" },
        { word: "自行车", hint: "两轮代步工具", category: "交通" },
        { word: "雪人", hint: "冬天堆出来", category: "自然" },
        { word: "企鹅", hint: "不会飞的鸟", category: "动物" },
        { word: "长颈鹿", hint: "脖子很长", category: "动物" },
        { word: "海豚", hint: "聪明的海洋动物", category: "动物" },
        { word: "火山", hint: "会喷发", category: "自然" },
        { word: "彩虹", hint: "雨后出现", category: "自然" },
        { word: "埃菲尔铁塔", hint: "法国地标", category: "地标" },
        { word: "比萨斜塔", hint: "著名倾斜建筑", category: "地标" },
        { word: "吉他", hint: "弦乐器", category: "音乐" },
        { word: "钢琴", hint: "黑白键乐器", category: "音乐" },
        { word: "篮球", hint: "球类运动", category: "运动" },
    ],
    hard: [
        { word: "薛定谔的猫", hint: "物理思想实验", category: "科学" },
        { word: "蒙娜丽莎", hint: "名画", category: "艺术" },
        { word: "光合作用", hint: "生物过程", category: "科学" },
        { word: "兵马俑", hint: "历史遗迹", category: "历史" },
        { word: "黑洞", hint: "天体物理", category: "宇宙" },
        { word: "引力波", hint: "时空涟漪", category: "科学" },
        { word: "量子纠缠", hint: "量子现象", category: "科学" },
        { word: "相对论", hint: "爱因斯坦理论", category: "科学" },
        { word: "基因编辑", hint: "生物技术", category: "科学" },
        { word: "纳米机器人", hint: "微型科技设想", category: "科技" },
        { word: "达芬奇密码", hint: "小说电影名", category: "文化" },
        { word: "最后的晚餐", hint: "文艺复兴名画", category: "艺术" },
        { word: "维纳斯的诞生", hint: "名画", category: "艺术" },
        { word: "清明上河图", hint: "中国古画", category: "艺术" },
        { word: "文艺复兴", hint: "欧洲历史时期", category: "历史" },
        { word: "工业革命", hint: "生产方式巨变", category: "历史" },
        { word: "丝绸之路", hint: "古代贸易通道", category: "历史" },
        { word: "巴别塔", hint: "神话建筑", category: "神话" },
        { word: "特洛伊木马", hint: "古希腊传说", category: "历史" },
        { word: "奥德赛", hint: "史诗作品", category: "文学" },
        { word: "神经网络", hint: "人工智能核心", category: "科技" },
        { word: "区块链", hint: "分布式账本", category: "科技" },
        { word: "云计算", hint: "互联网基础设施", category: "科技" },
        { word: "暗物质", hint: "宇宙学概念", category: "宇宙" },
        { word: "虫洞", hint: "时空捷径假说", category: "宇宙" },
    ],
};
function getRandomWord(difficulty) {
    const words = exports.WORD_BANK[difficulty] ?? exports.WORD_BANK.medium;
    return words[Math.floor(Math.random() * words.length)];
}
function getRandomCandidates(difficulty, count) {
    const words = exports.WORD_BANK[difficulty] ?? exports.WORD_BANK.medium;
    if (count <= 0)
        return [];
    // Shuffle copy and slice for uniqueness (MVP).
    const copy = [...words];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, Math.min(count, copy.length));
}
function getWordPool(difficulty) {
    return [...(exports.WORD_BANK[difficulty] ?? exports.WORD_BANK.medium)];
}
function getWordHint(word) {
    // Chinese word length hint: each char becomes "_" except spaces.
    return word
        .split("")
        .map((ch) => (ch === " " ? " " : "_"))
        .join(" ");
}
