from __future__ import annotations

from typing import Any
from urllib.parse import quote_plus

SUBJECT_PROFILES: list[dict[str, Any]] = [
    {
        "key": "advanced_math",
        "name": "高等数学",
        "aliases": ["高等数学", "高数", "微积分", "math", "calculus"],
        "recommended_ups": [
            {"name": "宋浩老师官方", "style": "板书极其细致、零基础友好、覆盖同济全书", "badge": "系统全程"},
            {"name": "武忠祥", "style": "概念透彻、重难点与解题方法归纳强", "badge": "强化拔高"},
            {"name": "猴博士", "style": "考前3-4小时套路模板速通、专治不挂科", "badge": "期末突击"},
            {"name": "蜂考", "style": "讲练结合、紧扣期末高频必考题型", "badge": "速成冲刺"},
        ],
        "full_course_presets": [
            {"label": "宋浩《高等数学》全套精讲（同济版）", "query": "宋浩 高等数学 全套", "preferred_up": "宋浩老师官方"},
            {"label": "武忠祥《高等数学》基础全程精讲", "query": "武忠祥 高等数学 基础全程", "preferred_up": "武忠祥"},
            {"label": "张宇《高等数学》系统基础课合集", "query": "张宇 高等数学 基础全套", "preferred_up": "张宇"},
        ],
        "exam_sprint_presets": [
            {"label": "猴博士高数（4小时不挂科系列）", "query": "猴博士 高数 4小时不挂科", "preferred_up": "猴博士"},
            {"label": "蜂考《高等数学》期末速成课", "query": "蜂考 高等数学 期末速成", "preferred_up": "蜂考"},
            {"label": "高等数学期末突击高频题型串讲", "query": "高等数学 期末突击 必考题型", "preferred_up": ""},
        ],
        "micro_topics": [
            "无穷小量的比较",
            "两个重要极限与等价无穷小",
            "间断点类型判定",
            "洛必达法则与泰勒展开",
            "复合函数与隐函数求导",
            "罗尔与拉格朗日中值定理",
            "不定积分换元与分部积分",
            "定积分应用与反常积分",
            "多元函数偏导数与全微分",
            "切平面与法线方程",
            "多元函数极值与拉格朗日乘数法",
            "二重积分计算与换序",
            "一阶与二阶常微分方程",
            "常数项级数与幂级数收敛域",
        ],
    },
    {
        "key": "linear_algebra",
        "name": "线性代数",
        "aliases": ["线性代数", "线代", "linear algebra"],
        "recommended_ups": [
            {"name": "宋浩老师官方", "style": "2.0/3.0新版粉笔板书，逻辑丝滑零卡顿", "badge": "系统全程"},
            {"name": "3Blue1Brown", "style": "几何直觉可视化理解矩阵与线性变换", "badge": "本质直觉"},
            {"name": "猴博士", "style": "3小时学会线性代数、抓大放小专攻拿分", "badge": "期末突击"},
            {"name": "蜂考", "style": "行列式/方程组/特征值速成题型套路", "badge": "速成冲刺"},
        ],
        "full_course_presets": [
            {"label": "宋浩《线性代数》全套高清板书", "query": "宋浩 线性代数 全套", "preferred_up": "宋浩老师官方"},
            {"label": "3Blue1Brown《线性代数的本质》中文字幕", "query": "3Blue1Brown 线性代数的本质", "preferred_up": "3Blue1Brown"},
            {"label": "李永乐《线性代数》系统精讲合集", "query": "李永乐 线性代数 全程", "preferred_up": "李永乐"},
        ],
        "exam_sprint_presets": [
            {"label": "猴博士线性代数（3小时不挂科）", "query": "猴博士 线性代数 3小时不挂科", "preferred_up": "猴博士"},
            {"label": "蜂考《线性代数》期末速成课", "query": "蜂考 线性代数 速成课", "preferred_up": "蜂考"},
            {"label": "线性代数期末2小时高频大题突击", "query": "线性代数 期末突击 2小时", "preferred_up": ""},
        ],
        "micro_topics": [
            "n阶行列式计算技巧",
            "抽象行列式与伴随矩阵公式",
            "初等变换求逆矩阵与矩阵方程",
            "矩阵的秩与性质",
            "向量组线性相关性判定",
            "极大线性无关组",
            "齐次与非齐次线性方程组通解",
            "特征值与特征向量计算",
            "实对称矩阵正交相似对角化",
            "二次型化标准形与正定性判定",
        ],
    },
    {
        "key": "probability",
        "name": "概率论与数理统计",
        "aliases": ["概率论", "概率统计", "概率论与数理统计", "probability"],
        "recommended_ups": [
            {"name": "宋浩老师官方", "style": "零基础友好、公式推导结合典型例题", "badge": "系统全程"},
            {"name": "余丙森", "style": "题型分类清晰、计算套路稳", "badge": "强化提高"},
            {"name": "猴博士", "style": "考前速通分布律、期望方差与参数估计", "badge": "期末突击"},
            {"name": "蜂考", "style": "数理统计/三大分布期末急救课", "badge": "速成冲刺"},
        ],
        "full_course_presets": [
            {"label": "宋浩《概率论与数理统计》全套精讲", "query": "宋浩 概率论与数理统计 全套", "preferred_up": "宋浩老师官方"},
            {"label": "余丙森《概率论》全程系统课", "query": "余丙森 概率论 全程", "preferred_up": "余丙森"},
        ],
        "exam_sprint_presets": [
            {"label": "猴博士概率论与数理统计（不挂科）", "query": "猴博士 概率论与数理统计 不挂科", "preferred_up": "猴博士"},
            {"label": "蜂考《概率论与数理统计》速成课", "query": "蜂考 概率论 速成", "preferred_up": "蜂考"},
        ],
        "micro_topics": [
            "全概率公式与贝叶斯公式",
            "一维随机变量分布与密度",
            "二维随机变量边缘与条件分布",
            "数学期望方差与协方差",
            "大数定律与中心极限定理",
            "三大抽样分布 卡方 t F",
            "矩估计与最大似然估计",
            "区间估计与假设检验",
        ],
    },
    {
        "key": "c_lang",
        "name": "C语言程序设计",
        "aliases": ["c语言", "c程序设计", "c programming"],
        "recommended_ups": [
            {"name": "翁恺", "style": "浙江大学名师，建立扎实编程思维与内存模型", "badge": "高校名师"},
            {"name": "鹏哥", "style": "比特就业课保姆级教学、代码实操极细致", "badge": "零基础全套"},
            {"name": "猴博士", "style": "语法与指针选择题/程序填空考前速记", "badge": "期末突击"},
            {"name": "蜂考", "style": "期末必考大题与指针专题急救", "badge": "速成冲刺"},
        ],
        "full_course_presets": [
            {"label": "浙江大学 翁恺《C语言程序设计》全套", "query": "翁恺 C语言程序设计 浙江大学", "preferred_up": "翁恺"},
            {"label": "鹏哥 C语言零基础入门到精通全套", "query": "鹏哥 C语言 零基础全套", "preferred_up": "鹏哥"},
            {"label": "小甲鱼 C语言经典全程教学", "query": "小甲鱼 C语言", "preferred_up": "小甲鱼"},
        ],
        "exam_sprint_presets": [
            {"label": "猴博士 C语言期末不挂科速通", "query": "猴博士 C语言 不挂科", "preferred_up": "猴博士"},
            {"label": "蜂考《C语言》期末突击课", "query": "蜂考 C语言 期末突击", "preferred_up": "蜂考"},
            {"label": "C语言期末考试必考编程题与改错题", "query": "C语言 期末考试 必考题", "preferred_up": ""},
        ],
        "micro_topics": [
            "指针与数组核心解析",
            "二级指针与函数指针",
            "结构体与链表操作",
            "递归与函数调用栈",
            "字符串处理与内存操作",
            "文件读写 fopen fread",
        ],
    },
    {
        "key": "cpp",
        "name": "C++面向对象程序设计",
        "aliases": ["c++", "面向对象", "cpp"],
        "recommended_ups": [
            {"name": "黑马程序员", "style": "基础+核心+STL+实战完整体系，口碑极高", "badge": "系统全程"},
            {"name": "翁恺", "style": "浙大面向对象原理讲解透彻", "badge": "高校名师"},
            {"name": "尚硅谷", "style": "语法与新特性深入讲解", "badge": "进阶精讲"},
            {"name": "蜂考", "style": "期末多态/继承/运算符重载突击", "badge": "期末突击"},
        ],
        "full_course_presets": [
            {"label": "黑马程序员《C++》从0到1完整全套", "query": "黑马程序员 C++ 全套教程", "preferred_up": "黑马程序员"},
            {"label": "浙江大学 翁恺《面向对象程序设计 C++》", "query": "翁恺 C++ 面向对象 浙江大学", "preferred_up": "翁恺"},
            {"label": "尚硅谷 C++ 系统精讲教程", "query": "尚硅谷 C++", "preferred_up": "尚硅谷"},
        ],
        "exam_sprint_presets": [
            {"label": "蜂考《C++》期末速成突击课", "query": "蜂考 C++ 期末速成", "preferred_up": "蜂考"},
            {"label": "C++ 面向对象期末突击（虚函数/多态/模板）", "query": "C++ 期末突击 面向对象", "preferred_up": ""},
            {"label": "C++ 期末高频程序阅读与编程大题", "query": "C++ 期末必考题型", "preferred_up": ""},
        ],
        "micro_topics": [
            "引用与指针区别",
            "类与对象构造析构",
            "继承与虚函数多态",
            "运算符重载",
            "模板与STL容器 vector map",
            "智能指针与内存管理",
        ],
    },
    {
        "key": "data_structure",
        "name": "数据结构",
        "aliases": ["数据结构", "算法与数据结构", "data structure"],
        "recommended_ups": [
            {"name": "王道计算机考研", "style": "408天花板级系统课，考点与大题覆盖全面", "badge": "全套权威"},
            {"name": "青岛大学-王卓", "style": "高校课堂动画板书俱佳、严蔚敏版同步最火", "badge": "教材同步"},
            {"name": "郝斌", "style": "通俗易懂，适合彻底搞明白指针链表树", "badge": "入门理解"},
            {"name": "蜂考", "style": "期末手算二叉树/最短路径/排序算法速通", "badge": "期末突击"},
        ],
        "full_course_presets": [
            {"label": "王道《数据结构》全套精讲", "query": "王道考研 数据结构 全套", "preferred_up": "王道"},
            {"label": "青岛大学 王卓《数据结构与算法》", "query": "青岛大学 王卓 数据结构", "preferred_up": "王卓"},
            {"label": "郝斌《数据结构》通俗精讲", "query": "郝斌 数据结构", "preferred_up": "郝斌"},
        ],
        "exam_sprint_presets": [
            {"label": "数据结构期末突击不挂科（含手算套路）", "query": "数据结构 期末突击 不挂科", "preferred_up": ""},
            {"label": "蜂考《数据结构》期末速成课", "query": "蜂考 数据结构 速成", "preferred_up": "蜂考"},
            {"label": "数据结构期末必考大题与代码题串讲", "query": "数据结构 期末必考大题", "preferred_up": ""},
        ],
        "micro_topics": [
            "时间复杂度分析",
            "链表逆置与合并",
            "栈和队列及表达式求值",
            "KMP字符串匹配",
            "二叉树遍历与线索二叉树",
            "哈夫曼树与并查集",
            "图的遍历与最短路径 Dijkstra",
            "最小生成树 Prim Kruskal",
            "拓扑排序与关键路径",
            "B树与哈希表冲突处理",
            "内部排序 快排 堆排 归并",
        ],
    },
    {
        "key": "operating_system",
        "name": "操作系统",
        "aliases": ["操作系统", "operating system", "os"],
        "recommended_ups": [
            {"name": "王道计算机考研", "style": "调度/PV/内存/磁盘考点最全、大题套路稳", "badge": "全套权威"},
            {"name": "哈工大李治军", "style": "名校经典、底层机制清晰", "badge": "名校公开课"},
            {"name": "南京大学蒋炎岩", "style": "现代操作系统硬核神课", "badge": "高阶推荐"},
            {"name": "蜂考", "style": "期末 PV操作/银行家算法/页面置换速通", "badge": "期末突击"},
        ],
        "full_course_presets": [
            {"label": "王道《操作系统》全套精讲", "query": "王道考研 操作系统 全套", "preferred_up": "王道"},
            {"label": "哈工大 李治军《操作系统》全程", "query": "哈工大 李治军 操作系统", "preferred_up": "李治军"},
        ],
        "exam_sprint_presets": [
            {"label": "操作系统期末突击不挂科（PV/死锁/页面置换）", "query": "操作系统 期末突击 不挂科", "preferred_up": ""},
            {"label": "蜂考《操作系统》期末速成课", "query": "蜂考 操作系统 速成", "preferred_up": "蜂考"},
        ],
        "micro_topics": [
            "进程调度算法",
            "PV操作与进程同步互斥",
            "死锁条件与银行家算法",
            "虚拟内存页面置换 LRU",
            "文件系统与磁盘调度",
        ],
    },
    {
        "key": "computer_network",
        "name": "计算机网络",
        "aliases": ["计算机网络", "计网", "computer network"],
        "recommended_ups": [
            {"name": "湖科大教书匠", "style": "神级动画微课堂，协议流程一看就懂", "badge": "全网公认神课"},
            {"name": "王道计算机考研", "style": "覆盖期末与考研全部计算及概念大题", "badge": "全套权威"},
            {"name": "中科大郑烇", "style": "自顶向下经典高校名师课堂", "badge": "名校公开课"},
        ],
        "full_course_presets": [
            {"label": "湖科大教书匠《计算机网络微课堂》全套", "query": "湖科大教书匠 计算机网络微课堂", "preferred_up": "湖科大教书匠"},
            {"label": "王道《计算机网络》全套精讲", "query": "王道考研 计算机网络 全套", "preferred_up": "王道"},
        ],
        "exam_sprint_presets": [
            {"label": "计算机网络期末突击不挂科（子网/TCP/路由）", "query": "计算机网络 期末突击 不挂科", "preferred_up": ""},
            {"label": "计算机网络期末高频计算大题速成", "query": "计算机网络 期末 速成 必考题", "preferred_up": ""},
        ],
        "micro_topics": [
            "OSI与TCP/IP五层模型",
            "子网划分与CIDR",
            "ARP与路由转发协议",
            "TCP三次握手四次挥手",
            "TCP流量控制与拥塞控制",
            "HTTP与DNS解析流程",
        ],
    },
    {
        "key": "computer_organization",
        "name": "计算机组成原理",
        "aliases": ["计算机组成原理", "计组", "组成原理"],
        "recommended_ups": [
            {"name": "王道计算机考研", "style": "IEEE754/Cache/指令流水线讲解极其清晰", "badge": "全套权威"},
            {"name": "哈工大刘宏伟", "style": "高校标准体系、硬件通路细致", "badge": "名校公开课"},
        ],
        "full_course_presets": [
            {"label": "王道《计算机组成原理》全套精讲", "query": "王道考研 计算机组成原理 全套", "preferred_up": "王道"},
            {"label": "哈工大 刘宏伟《计算机组成原理》", "query": "哈工大 刘宏伟 计算机组成原理", "preferred_up": "刘宏伟"},
        ],
        "exam_sprint_presets": [
            {"label": "计算机组成原理期末突击不挂科", "query": "计算机组成原理 期末突击 不挂科", "preferred_up": ""},
        ],
        "micro_topics": [
            "补码与IEEE754浮点数",
            "Cache映射与替换算法",
            "指令寻址方式与流水线",
            "微程序控制器与中断系统",
        ],
    },
    {
        "key": "database",
        "name": "数据库系统原理",
        "aliases": ["数据库", "数据库原理", "数据库系统", "sql", "database"],
        "recommended_ups": [
            {"name": "蜂考", "style": "4小时搞定 SQL、ER图、关系代数与范式大题", "badge": "期末突击"},
            {"name": "尚硅谷", "style": "SQL语法实操与事务底层细致讲解", "badge": "系统实战"},
            {"name": "王珊", "style": "国内经典教材原版教学体系", "badge": "教材原版"},
        ],
        "full_course_presets": [
            {"label": "大学《数据库系统概论》全套精讲", "query": "数据库系统概论 全套 教程", "preferred_up": ""},
            {"label": "尚硅谷 MySQL / 数据库全套精讲", "query": "尚硅谷 数据库 MySQL 全套", "preferred_up": "尚硅谷"},
        ],
        "exam_sprint_presets": [
            {"label": "蜂考《数据库》期末4小时突击课", "query": "蜂考 数据库 突击 速成", "preferred_up": "蜂考"},
            {"label": "数据库期末不挂科（SQL/范式/ER图）", "query": "数据库 期末突击 不挂科", "preferred_up": ""},
        ],
        "micro_topics": [
            "E-R图转关系模式",
            "关系代数与除法运算",
            "SQL嵌套查询与连接聚合",
            "函数依赖与候选码求法",
            "范式判定 1NF 2NF 3NF BCNF",
            "事务ACID与封锁并发控制",
        ],
    },
    {
        "key": "college_physics",
        "name": "大学物理",
        "aliases": ["大学物理", "大物", "physics"],
        "recommended_ups": [
            {"name": "猴博士", "style": "分力/热/电/光/振波各几小时速成，公式套路直接拿分", "badge": "期末救星"},
            {"name": "蜂考", "style": "高斯定理/安培环路/波动光学题型串讲", "badge": "速成冲刺"},
        ],
        "full_course_presets": [
            {"label": "大学物理（力学/热学/电磁学/光学）系统课程", "query": "大学物理 全套教学", "preferred_up": ""},
        ],
        "exam_sprint_presets": [
            {"label": "猴博士《大学物理》全系列不挂科突击", "query": "猴博士 大学物理 不挂科", "preferred_up": "猴博士"},
            {"label": "蜂考《大学物理》期末速成课", "query": "蜂考 大学物理 速成", "preferred_up": "蜂考"},
        ],
        "micro_topics": [
            "刚体转动定律与角动量守恒",
            "热力学第一定律与卡诺循环",
            "高斯定理求电场强度",
            "安培环路定理与法拉第电磁感应",
            "杨氏双缝与薄膜干涉",
            "单缝夫琅禾费衍射",
        ],
    },
    {
        "key": "discrete_math",
        "name": "离散数学",
        "aliases": ["离散数学", "离散", "discrete math"],
        "recommended_ups": [
            {"name": "屈婉玲", "style": "北大经典教材体系，数理逻辑与图论权威", "badge": "教材权威"},
            {"name": "蜂考", "style": "主析取范式/等价关系/欧拉图哈密顿图速通", "badge": "期末突击"},
        ],
        "full_course_presets": [
            {"label": "北京大学 屈婉玲《离散数学》全套", "query": "屈婉玲 离散数学 全套", "preferred_up": "屈婉玲"},
            {"label": "离散数学系统精讲合集", "query": "离散数学 全套 精讲", "preferred_up": ""},
        ],
        "exam_sprint_presets": [
            {"label": "离散数学2小时期末突击不挂科", "query": "离散数学 期末突击 不挂科", "preferred_up": ""},
            {"label": "蜂考《离散数学》期末速成课", "query": "蜂考 离散数学 速成", "preferred_up": "蜂考"},
        ],
        "micro_topics": [
            "主析取与主合取范式",
            "谓词逻辑等值演算",
            "等价关系与偏序哈斯图",
            "群环域代数系统",
            "欧拉图与哈密顿图",
        ],
    },
]


def build_bilibili_search_url(keyword: str, *, order: str = "click") -> str:
    clean = " ".join(keyword.strip().split())
    return f"https://search.bilibili.com/video?keyword={quote_plus(clean)}&order={order}"


def match_subject_profile(subject_name: str) -> dict[str, Any]:
    """Match a university subject name to a curated profile, or return a generic 3-section profile."""
    raw = (subject_name or "").strip()
    lowered = raw.lower()
    for profile in SUBJECT_PROFILES:
        for alias in profile["aliases"]:
            if alias.lower() in lowered or lowered in alias.lower():
                return profile

    display = raw or "大学课程"
    return {
        "key": "generic",
        "name": display,
        "aliases": [display],
        "recommended_ups": [
            {"name": "高校公开课 / MOOC合集", "style": "按播放量优先匹配免费系统全套课", "badge": "系统全程"},
            {"name": "猴博士 / 蜂考", "style": "考前数小时重点题型快速突击", "badge": "期末突击"},
        ],
        "full_course_presets": [
            {"label": f"《{display}》全部内容系统精讲全套", "query": f"{display} 全套 精讲", "preferred_up": ""},
            {"label": f"《{display}》大学慕课 / 完整合集", "query": f"{display} 全部章节 完整版", "preferred_up": ""},
        ],
        "exam_sprint_presets": [
            {"label": f"《{display}》期末突击不挂科速成", "query": f"{display} 期末突击 不挂科", "preferred_up": ""},
            {"label": f"蜂考 / 考前《{display}》速成冲刺", "query": f"{display} 期末速成 必考题型", "preferred_up": "蜂考"},
        ],
        "micro_topics": [
            f"{display} 核心概念精讲",
            f"{display} 高频计算与例题",
        ],
    }
