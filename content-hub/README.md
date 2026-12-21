# 内容中枢（Content Hub）

[draft-flow](../README.md) 的创作资料、运行时提示词和项目设计文档统一放在这里。

[后续问题与推荐方案](design/decisions.md)汇总了写稿、配图、投递和维护的默认选择，以及需要作者确认的事项。

## 写作与选题

| 想了解什么 | 阅读入口 |
| --- | --- |
| 作者的语气、篇幅、标题、配图及审稿偏好 | [写作访谈整理](writing/author-preferences.md) |
| 如何从作者的博客和修改意见中学习，区分单篇要求和长期偏好 | [写作偏好如何更新](writing/style-learning.md) |
| 封面底图、正文插画风格与透明装饰 | [视觉素材库](assets/README.md) |
| 当前选题、写稿和审核共同遵守的规则 | [写作规则](writing/rules.md) |
| 如何从原文取舍细节、修正时间和因果关系 | [原文与改稿示例](writing/examples.md) |
| 如何从同一批素材里找出不同的切入点 | [八种选题模板](topics/README.md) |
| 如何收录手动灵感、保留未选中的角度和定期整理候选 | [选题池设计](design/topic-pool.md) |

## 从选题到审稿

以下文档供编辑查阅。程序按阶段执行研究和审核，未直接将三份全文放入提示词。

1. [按需研究项目](research/sources.md)　确定需要核实的问题，判断什么时候查源码、测试或版本记录。
2. [写前材料单与实例](research/brief.md)　用 draft-flow 的微信投递流程演示如何从证据确定文章范围。
3. [审稿与修订清单](review/checklist.md)　逐项检查事实、个人口吻、配图和彩蛋，区分需要修改的问题和可选建议。

## 提示词与圆桌

程序会将写作规则与当前阶段的提示词组合使用。[编辑模块](../src/editor/guidance.ts)按作者偏好中的 `stages` 标记提取对应章节。选题时读取八种模板的名称和简介，后续使用选中模板。改稿示例供人工查阅。

| 阶段 | 运行时读取的文档 |
| --- | --- |
| 选题 | [选择候选和角度](prompts/select.md) |
| 查证与大纲 | [研究](prompts/research.md) · [大纲](prompts/outline.md) |
| 初稿与修订 | [写稿](prompts/write.md) |
| 事实与文风审核 | [审核](prompts/review.md) |
| 万事屋素材场和成稿场 | [圆桌配置](roundtable/desk/table.md) · [银时](roundtable/desk/seats/01-gintoki.md) · [新八](roundtable/desk/seats/02-shinpachi.md) · [神乐](roundtable/desk/seats/03-kagura.md) |

## 项目设计

设计文档包含尚未实现的方案。当前可用功能和命令见[项目说明](../README.md)。

- [从公开素材到微信草稿](design/pipeline.md)
- [创作数据仓库的目录和文件示例](design/data-repository.md)
- [配图适配器与选择规则](design/graphics.md)
- [任务频率](design/operations.md#任务频率) · [跳过无变化的 AI 调用](design/operations.md#没有新内容时跳过-ai) · [文章台账](design/operations.md#文章台账)
- [环境变量分组与 initx env](design/environment.md)
