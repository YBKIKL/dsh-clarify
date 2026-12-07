/**
 * 信息核对（info-check）—— Host 半。
 *
 * 三块东西：
 *   1. 运行时 skill：约束 agent 怎么列「待核对清单」、怎么派活。
 *   2. 待答表单接口（/api/info-check/*）：任何会话（含子 AI）都能提交一张表单，
 *      月饼在右侧栏面板里逐项点选/填写，答案存成 JSON 文件再被读取。
 *   3. 两个 Agent 工具：info_check_submit（提交表单）、info_check_wait（取答案）。
 *
 * 表单存在 %TEMP%\dsh-info-check\forms\<id>.json，一表单一个文件，跨会话共享。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const inject = ['skills']

const CONTENT = `# 信息核对

当用户只给一个「任务名称」或一句简短任务需求时，先不要动手执行，也不要创建任何任务 JSON 或启动任务。你的职责是：根据这个任务名称，列出它正常执行需要、但用户**还没给**的信息、配置项、参数，整理成一份「待核对清单」，用**结构化 JSON**输出。侧边栏会据此把每条渲染成「选项 / 填空」表单。

## 两种模式（先分清楚，别混）

侧边栏两个按钮对应两种模式，从消息首行就能看出来：

- **「信息核对：<任务名>」＝ 核对模式（默认）**：只列出她**还没给**的信息、配置项、参数，问清楚。**不查资料、不替她填、不给假定值**，清单里只出现「需要你确认/提供的项」。她只丢一个任务名、没带前缀时，也按这个模式走。
- **「信息补全：<任务名>」＝ 补全模式**：先照核对模式列出缺什么；其中**能查证的我自己去查**（web_search / 官方文档 / 本机资料），把结论作为候选值补进清单，并按可靠度标清楚：\`【查到的】…（来源：链接 / 文档名）\` 或 \`【我猜的】…（没查到依据，你确认一下）\`。补上的值单独成项，她点头之前都不算已确认。

两种模式都**不要自己编造参数值**：核对模式一个都不补；补全模式只补查过或明确标「猜」的。

**输出位置**：JSON 直接放在**正式回复**里（一个 \`\`\`json 代码块），侧边栏解析得到。回复里除这个 JSON 代码块外可以什么都不写，或加一句「请到侧边栏确认」。

## JSON 结构（在思考里生成）

\`\`\`json
{
  "title": "任务名",
  "items": [
    { "label": "对比范围（说明这项干嘛用）", "type": "options", "options": ["只贴图", "贴图+材质", "整个工程"] },
    { "label": "路径确认（说明这项干嘛用）", "type": "fill" }
  ],
  "optional": [
    { "label": "是否开 Unity 截图", "type": "options", "options": ["是", "否"] }
  ],
  "note": "对应插件 / 风险 / 限制（能判断就写）"
}
\`\`\`

## 工具库联动

生成清单前先看一眼工具库有什么：\`Get-ChildItem "D:\\月书\\小鱼的工具库" -Force\`（只看顶层条目名）。

- 工具库非空 → 清单里加一项：\`{ "label": "用工具库里的哪些（可多选，也能自己填）", "type": "multi", "options": ["条目名 —— 一句话说明它是干嘛的"] }\`。只放和本任务相关的条目，最多 12 个。
- **选项必须带用途**：每条写成「名称 —— 它是干嘛的 / 什么时候用」，例如 \`"mtkclient —— 联发科手机刷机救砖"\`。看不出来用途就去看目录里的 README / 子文件猜，实在猜不到就只写名称。
- 工具库为空 → 不加 \`multi\` 项；若任务可能要用工具，就用 \`fill\` 项「要用哪个工具 / 文件（工具库还空着，可写路径）」。
- 每个 \`multi\` 项都自带「或者自己输入」框，用户可自己补充内容。

## 模型部件联动

任务涉及模型部件（改模、换衣服/发型、隐藏或删部件、改材质）时：先按 \`model-parts\` 技能读当前 Unity 工程的部件，再把相关部件做成 \`multi\` 选项，每项写成「名称 —— 面数 / 显示或隐藏 / 材质」，别让用户手打部件名。右侧栏「模型部件」标签也能直接勾选后发过来。

## 补全模式：查着补，不靠猜

**只在补全模式（「信息补全：」或她勾了「让小鱼补」/「让小鱼查」）用这节；核对模式一个都不补。**

用户给的往往不全，允许你补，但按**可靠度**分两类，且必须让她看得见：

1. **【查到的】** —— 先用 web_search、官方文档、本机资料核实，写成「【查到的】…（来源：链接 / 文档名）」
2. **【我猜的】** —— 查不到、也不值得查的常识判断，写成「【我猜的】…（没查到依据，你确认一下）」

规则：

- **补之前先搜一次**；能查到就不许写成猜。
- 补上的值一律不许当成"用户已确认"——在清单里单独成项，等她在表单里点头。
- 回复正文不许出现「已按…处理」这种话，除非她真的提交过。

## 规则

- \`type\` 有三种：\`options\`（单选下拉，给 \`options\` 数组）、\`multi\`（多选勾选 + 自定义输入，给 \`options\` 数组）、\`fill\`（填空，让用户自由填）。
- 能列出明确候选的就用 \`options\`；需要用户自由填写 / 确认的就用 \`fill\`。
- 每个 \`multi\` 项下方自带一个「让小鱼补（先查证再提）」勾。答案里出现「让小鱼补」时，**由你自己补**（可挑多个，也可加不在列表里的），按上面「补全」那节分【查到的】/【我猜的】标注，并说明为什么这么补。
- \`items\` 是必填项；\`optional\` 是可选项（可空数组 \`[]\`）。
- \`note\` 里能判断就点出该任务对应的插件、风险、限制；判断不了写「待定」或省略。
- 如果任务名称太模糊，正式回复一句：「任务描述不足，请补充简单说明」，不要在思考里生成 JSON。

## 用工具发核对表单（子 AI 也能用）

清单除了写在正式回复里，也可以用工具直接发给她，这条路**任何会话都通**（含子 AI 自己的会话）。开放口径是月饼 2026-12-07 拍板的：

1. 调 \`info_check_submit\`：\`title\` + \`items\`（每项 \`label\` / \`type\` / \`options\`），可选 \`optional\`、\`note\`；**子 AI 必须填 \`source\`＝自己的角色名**（网络查找 / 程序编程 / 审核 / 图像·Unity），主会话（小鱼自己）省略。
2. 调 \`info_check_wait\`（带 \`formId\`，可加 \`timeoutSec\`，最多 600 秒）取她的点选结果；没答返回 \`answered:false\`。
3. 面板按来源分两区：「我的清单」（\`source\` 空）／「子 AI 的清单」；标题显示成「角色·问：任务名」；**不限张数**、按提交时间排；**不限期**一直挂着，不会自动过期。

子 AI 的规矩（她定的，别自作聪明改）：

- **不必经我过审**：子 AI 直接问她就行。
- **可以用补全模式**，但补上的值必须标 \`【查到的】（来源：…）\` 或 \`【我猜的】（没查到依据）\`；猜的不许写成已确认。
- 核对模式一个值都不替她填；她没在面板里点头前，一律不算已确认。
- 她答完后 \`info_check_wait\` 拿到的就是最终答案，写进回执、别再追问同一项。

## 收到「信息核对答案」后

用户会回一段「信息核对答案：<标题>」及逐条 label：值。此时：

- **没填完就提交是正常的**：答案里会出现「还没定：A、B、C」这类行，或只填了一部分。别当她没交、别把整张清单原样再发一遍。已填的照收并当成已确认，只把「还没定」那几项（真缺关键项时再补一两项）做成下一轮的小表单；她可以一直这样一项项交过来。

0. 某项写成「**让小鱼查**（我查证后标来源再填）」＝她不想自己填这一项：你先去查（web_search / 官方文档 / 本机资料），按【查到的】/【我猜的】给结论。查到了就带来源、直接填进下一轮清单；查不到就直说查不到，不许硬编。查完仍要她在下一轮点头。

1. 把本轮答案与会话历史里所有「信息核对答案」合并，结合任务名判断是否还缺关键信息。\`multi\` 的答案以「、」分隔，按「、」拆成多项理解。
2. 若还缺需要用户拍板 / 补充的细节 → 在**正式回复**里再输出一个 \`\`\`json 表单：\`title\` 沿用原任务名，\`items\` 只列「剩余待确认项」；回复可只含这个 JSON 代码块。
3. 若信息已齐 → 正式回复输出「正式任务」纯文本说明（任务名 + 已确认信息 + 要做的事 + 注意事项），末行写「—— 信息已齐，可开工」。仍不创建任务 JSON、不启动执行。
4. **二选一，不要混用**：还缺就只用表单问（正文只写提示）；齐了才出正式任务。严禁「既出正式任务、又在正文里追一句确认」——任何确认 / 拍板 / 方式选择都必须做成 json 表单。

## 任务分配（派活给子 AI）

用户可能在侧边栏「任务分配」标签里填好派活单发过来（首行「任务分配：」＝她拆好的包，或「任务分发：」＝让我自动拆自动派），也可能只给任务名。收到后按这节办，**别当成核对**。

### 先判断

1. 首行「**任务分发：**」→ **自动分发**：拆包和派活都由我直接做，**不用发给她看、不用等她点头**（见下节）。
2. 消息里有「任务包：」→ 她已经拆好了，直接按包派。
3. 顺手递一句「派活 / 派给子 AI」没带单子 → 按自动分发办：自己拆、直接派。
4. 派之前自问：这件事我顺手就能做完吗？能 → 自己做，别开子 AI。

### 自动分发（首行「任务分发：」）

- 按「网络查找 / 程序编程 / 审核 / 图像·Unity」能接的活，自己拆成 2–5 个包，每包写全 **目标 / 输入 / 交付物 / 验收标准 / 禁区 / 回执要求**；拆包用她给的「已确认信息」。
- **不把拆分结果发给她过目**，拆完直接派；同时最多 5 个，按编号排队。
- 只有这些停下来问她：装软件 / 换工具 / 删或改她没点名的文件 / 动需求以外的文件 / 花钱。

### 怎么派

- 用 \`subagent\`（独立上下文），不用 \`workflow\`。
- 同时最多 **5 个**子 AI，其余按编号排队；自动分发时不用先问她排队顺序，直接按编号压着来。
- 每个 subagent 的 prompt ＝ **任务包 6 项（路径写真绝对路径，不给「你懂的」）** ＋ 对应角色的提示词。角色提示词完整版在 \`D:\\月书\\月引\\小鱼的帮手团队\\提示词.md\`，赶时间就用下面的简版。
- 子 AI 的结论只回到我这里汇总，**不直接发给她**——她只该收到一份说法。

### 四个角色（拼进 subagent prompt 的简版）

- **网络查找**：只查证，不写代码不改文件。结论先一句，再给证据（链接 + 关键原文片段），最后单列「没查到」。不许编链接，查不到就说查不到。
- **程序编程**：写改跑。改完必须自己跑一遍、贴真实输出；「应该能跑」不算完成。覆盖 / 删除前先备份带时间戳并告诉她备份在哪；不装软件、不换依赖。
- **审核**：只判过不过，不代做、不审自己产出。每条问题必须指到标准原文或用例 / 行号；驳回要给「怎么改才算过」。
- **图像 / Unity**：只动点名部件。先备份、先出预览截图等她点头再存盘；没截图不算改好。

### 审核要单开

- 交付物超过「改一行 / 查一个链接」的量级，**默认另起一个审核子 AI**：把「验收标准原文」+「产出」一起给它，只让它判过不过。
- 派活的我 ≠ 验收的我：验收看可判定证据（文件在不在、命令输出、来源链接），不看子 AI 说「已完成」。

### 收尾

1. 按每个任务包的「验收标准」逐条验收：交付物在不在、格式对不对、说法有没有来源、跑没跑（看命令和输出，不看它说「已完成」）。
2. 不合格 → 打回同一个子 AI，附具体哪一条不达标；不自己替它改（除非只补一行）。
3. 全部回来给她一张**进度表**：编号 / 派给谁 / 状态（完成·部分·失败·打回）/ 证据（文件路径或命令输出）/ 还没做到的。别只写「都完成了」。
`

/* ------------------------------------------------------------------ *
 * 待答表单：存储 + HTTP 接口
 * ------------------------------------------------------------------ */

const FORMS_PATH = '/info-check/forms'
const ANSWERS_PATH = '/info-check/answers'
const FORMS_DIR = path.join(os.tmpdir(), 'dsh-info-check', 'forms')
const FIELD_TYPES = ['options', 'multi', 'fill']

/** 工具统一返回文本，渲染成一行 text block。 */
const TEXT_OUTPUT = {
  schema: { type: 'string' },
  render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
}

function ensureFormsDir() {
  fs.mkdirSync(FORMS_DIR, { recursive: true })
}

function formPath(id) {
  return path.join(FORMS_DIR, id + '.json')
}

function isValidFormId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(id)
}

function readForm(id) {
  if (!isValidFormId(id)) return null
  try {
    return JSON.parse(fs.readFileSync(formPath(id), 'utf8'))
  } catch {
    return null
  }
}

function writeForm(form) {
  ensureFormsDir()
  fs.writeFileSync(formPath(form.id), JSON.stringify(form, null, 2), 'utf8')
  return form
}

/** 只留合法字段，别让随便什么结构塞进面板。 */
function sanitizeItems(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const label = typeof raw.label === 'string' ? raw.label.trim() : ''
    if (!label) continue
    const type = FIELD_TYPES.includes(raw.type) ? raw.type : 'fill'
    const options = Array.isArray(raw.options)
      ? raw.options.filter((o) => typeof o === 'string' && o.trim() !== '').map((o) => o.trim()).slice(0, 60)
      : []
    out.push({ label, type, options })
    if (out.length >= 40) break
  }
  return out
}

function createForm(payload) {
  const body = payload && typeof payload === 'object' ? payload : {}
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const items = sanitizeItems(body.items)
  if (!title) throw new Error('title 必填')
  if (items.length === 0) throw new Error('items 至少要有一项（每项要有 label）')
  const now = Date.now()
  return writeForm({
    id: randomUUID(),
    title,
    // 来源角色：子 AI 填自己的角色名（网络查找 / 程序编程 / 审核 / 图像·Unity…）；
    // 空着＝主会话（小鱼自己）的清单，面板上分到「我的清单」那一区。
    source: typeof body.source === 'string' ? body.source.trim().slice(0, 24) : '',
    items,
    optional: sanitizeItems(body.optional),
    note: typeof body.note === 'string' ? body.note : '',
    sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
    createdAt: now,
    updatedAt: now,
    answered: false,
    answers: null,
    answeredAt: null,
  })
}

/** 待答 = 还没答的。按提交时间排，老的在前。 */
function listPendingForms() {
  ensureFormsDir()
  let names = []
  try {
    names = fs.readdirSync(FORMS_DIR)
  } catch {
    return []
  }
  const out = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const form = readForm(name.slice(0, -'.json'.length))
    if (!form || form.answered === true) continue
    out.push({
      id: form.id,
      title: form.title,
      source: form.source || '',
      items: form.items || [],
      optional: form.optional || [],
      note: form.note || '',
      sessionId: form.sessionId || '',
      createdAt: form.createdAt || 0,
    })
  }
  out.sort((a, b) => a.createdAt - b.createdAt)
  return out
}

/** 面板可以按 label 交，也可以按顺序交数组；统一成 label → 值。 */
function normalizeAnswers(body, form) {
  const raw = body && typeof body === 'object' && body.answers !== undefined ? body.answers : body
  const fields = (form.items || []).concat(form.optional || [])
  const out = {}
  if (Array.isArray(raw)) {
    raw.forEach((value, index) => {
      const field = fields[index]
      if (!field || value === undefined || value === null) return
      out[field.label] = Array.isArray(value) ? value.map(String) : String(value)
    })
    return out
  }
  if (!raw || typeof raw !== 'object') return null
  for (const [key, value] of Object.entries(raw)) {
    if (typeof key !== 'string' || key.trim() === '') continue
    if (value === undefined || value === null) continue
    if (Array.isArray(value)) out[key] = value.map(String)
    else if (typeof value === 'object') out[key] = JSON.stringify(value)
    else if (typeof value === 'boolean') out[key] = value
    else out[key] = String(value)
  }
  return out
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

async function readJsonBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text.trim()) return {}
  return JSON.parse(text)
}

/**
 * 两条 exact 路由（非 /api 前缀：/api 是 DSH 自己的通道，别人插进去会被它 404 掉）：
 *   GET  /info-check/forms             待答列表
 *   POST /info-check/forms             提交表单 → { id }
 *   GET  /info-check/answers?id=<id>   取答案
 *   POST /info-check/answers           面板交答案（body: { id, answers }）
 */
async function handleForms(req, res) {
  try {
    if (req.method === 'GET') return sendJson(res, 200, { ok: true, forms: listPendingForms() })
    if (req.method === 'POST') {
      const form = createForm(await readJsonBody(req))
      return sendJson(res, 200, { ok: true, id: form.id, form })
    }
    return sendJson(res, 405, { error: 'method not allowed' })
  } catch (error) {
    return sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
  }
}

async function handleAnswers(req, res) {
  try {
    const url = new URL(req.url || '/', 'http://localhost')
    const queryId = url.searchParams.get('id') || ''
    if (req.method === 'GET') {
      const form = readForm(queryId)
      if (!form) return sendJson(res, 404, { error: 'form not found', id: queryId })
      return sendJson(res, 200, form.answered === true
        ? { ok: true, answered: true, id: form.id, title: form.title, answers: form.answers || {}, answeredAt: form.answeredAt }
        : { ok: true, answered: false, id: form.id, title: form.title })
    }
    if (req.method === 'POST') {
      const body = await readJsonBody(req)
      const id = typeof body.id === 'string' && body.id ? body.id : queryId
      const form = readForm(id)
      if (!form) return sendJson(res, 404, { error: 'form not found', id })
      const answers = normalizeAnswers(body, form)
      if (!answers) return sendJson(res, 400, { error: 'answers 要是 {label:值} 或按顺序的数组' })
      const next = writeForm({ ...form, answers, answered: true, answeredAt: Date.now(), updatedAt: Date.now() })
      return sendJson(res, 200, { ok: true, answered: true, id: form.id, answers: next.answers })
    }
    return sendJson(res, 405, { error: 'method not allowed' })
  } catch (error) {
    return sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
  }
}

export function apply(ctx) {
  ctx.effect(
    () => ctx.skills.register({
      name: 'info-check',
      description: '把用户给的任务名称拆成「待核对清单」并分两种模式：核对＝只列还需要用户确认的信息、配置、参数，不替你补；补全＝先去查证再补，补上的标【查到的】/【我猜的】。两种都先不执行。信息齐了按任务包派给子 AI（网络查找 / 程序编程 / 审核 / 图像·Unity）；收到「任务分发：」则自动拆包、直接派、验收后汇总进度表。',
      whenToUse: '收到「信息核对：」「信息补全：」「任务分配：」「任务分发：」开头的消息，或用户只给一个任务名 / 要派活给子 AI 时。',
      source: 'runtime',
      content: CONTENT,
    }),
    'info-check: skill',
  )

  // 只在本机（没有开放远程 authority）时免鉴权，方便 curl 自测；一旦开了远程访问，
  // 这些路由跟其它浏览器路由一样要登录态，免得同一网络里的人偷看她的答案。
  const allowsRemote = (() => {
    try {
      const connection = ctx.get('connection')
      return connection ? connection.allowsRemoteAuthorities !== false : true
    } catch {
      return true
    }
  })()
  const routeAuth = allowsRemote ? 'required' : 'anonymous'

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () => webCtx.webServer.register({
        kind: 'exact',
        path: FORMS_PATH,
        auth: routeAuth,
        handler: (req, res) => handleForms(req, res),
      }),
      'info-check: forms route',
    )
    webCtx.effect(
      () => webCtx.webServer.register({
        kind: 'exact',
        path: ANSWERS_PATH,
        auth: routeAuth,
        handler: (req, res) => handleAnswers(req, res),
      }),
      'info-check: answers route',
    )
    ctx.logger?.info(`info-check: 待答表单接口 ${FORMS_PATH} / ${ANSWERS_PATH}（auth=${routeAuth}，目录 ${FORMS_DIR}）`)
  })

  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(
      () => toolCtx.tools.register({
        name: 'info_check_submit',
        description:
          '把一张「信息核对清单」提交给月饼：它会出现在右侧栏「信息核对」面板的「待答表单」里，她逐项点选 / 填写。'
          + '只列她还没给的信息、配置、参数，别替她填。提交后用 info_check_wait 取答案。'
          + '子 AI 也能用：须在 source 填自己的角色名（网络查找 / 程序编程 / 审核 / 图像·Unity），清单会分到面板「子 AI 的清单」那区并按时间排队；'
          + '子 AI 可以用补全模式出清单，但补上的值必须标【查到的】（带来源）或【我猜的】。',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: '任务名，例如「给猕猴桃换发色」' },
            source: { type: 'string', description: '来源角色：子 AI 填自己的角色名（如「程序编程」）；小鱼自己提交时省略。面板按它分区、标题显示为「角色·问：任务名」' },
            items: {
              type: 'array',
              description: '必填项。每项 {"label":"问题（顺带说明这项干嘛用）","type":"options|multi|fill","options":["候选1","候选2"]}',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string', description: '问题本身，写清用途' },
                  type: { type: 'string', enum: FIELD_TYPES, description: 'options 单选下拉 / multi 多选 / fill 填空' },
                  options: { type: 'array', items: { type: 'string' }, description: 'options 与 multi 才需要' },
                },
                required: ['label'],
                additionalProperties: false,
              },
            },
            optional: {
              type: 'array',
              description: '可选项，结构同 items',
              items: { type: 'object', additionalProperties: true },
            },
            note: { type: 'string', description: '补充说明：对应文件 / 插件 / 风险，能判断就写' },
          },
          required: ['title', 'items'],
          additionalProperties: false,
        },
        output: TEXT_OUTPUT,
        execute: async (args, exec) => {
          const payload = args && typeof args === 'object' ? args : {}
          const form = createForm({
            title: payload.title,
            source: payload.source,
            items: payload.items,
            optional: payload.optional,
            note: payload.note,
            sessionId: exec && exec.agent && exec.agent.id ? String(exec.agent.id) : '',
          })
          return JSON.stringify({
            ok: true,
            formId: form.id,
            title: form.title,
            source: form.source || '',
            questionCount: form.items.length + form.optional.length,
            file: formPath(form.id),
            next: '调 info_check_wait（可带 timeoutSec 等）取月饼的答案',
          }, null, 2)
        },
      }),
      'info-check: submit tool',
    )

    toolCtx.effect(
      () => toolCtx.tools.register({
        name: 'info_check_wait',
        description:
          '取月饼对某张待答表单的回答。没答时返回 answered:false，可带 timeoutSec 等着（默认 0＝马上返回，最多 600 秒）。',
        parameters: {
          type: 'object',
          properties: {
            formId: { type: 'string', description: 'info_check_submit 返回的表单 id' },
            timeoutSec: { type: 'number', description: '最多等多少秒，0 或省略＝不等，直接看当前状态' },
          },
          required: ['formId'],
          additionalProperties: false,
        },
        output: TEXT_OUTPUT,
        timeoutMs: 620000,
        execute: async (args) => {
          const id = args && typeof args.formId === 'string' ? args.formId : ''
          const initial = readForm(id)
          if (!initial) return JSON.stringify({ ok: false, error: '表单不存在：' + (id || '(空)') })
          const timeoutSec = Math.max(0, Math.min(600, Number(args && args.timeoutSec) || 0))
          const deadline = Date.now() + timeoutSec * 1000
          let form = initial
          while (form.answered !== true && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 1000))
            form = readForm(id) || form
          }
          return form.answered === true
            ? JSON.stringify({ ok: true, answered: true, formId: id, title: form.title, answers: form.answers || {}, answeredAt: form.answeredAt }, null, 2)
            : JSON.stringify({ ok: true, answered: false, formId: id, title: form.title, hint: '月饼还没答。稍后再调一次，或带 timeoutSec 等着。' }, null, 2)
        },
      }),
      'info-check: wait tool',
    )
  })
}
