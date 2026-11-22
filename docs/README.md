# 开发者文档

`docs/` 目录下只写**现在**的项目事实：代码怎么组织、
运行时是什么样、有哪些已定的决策约束等。

## 说明文档

| 文档                                   | 读它是为了搞清楚                                         |
| -------------------------------------- | -------------------------------------------------------- |
| [architecture.md](architecture.md)     | 模块划分、启动与 reader 生命周期、插入/渲染链路、补丁点  |
| [constraints.md](constraints.md)       | 必须遵守的约束、已定方案及理由                           |
| [rich-text.md](rich-text.md)           | 标注内容的语法、识别、解析/渲染、编辑器与 rect 几何      |
| [zotero-runtime.md](zotero-runtime.md) | Zotero 内部行为中会直接影响本插件的事实（tag/comment/…） |
| [performance.md](performance.md)       | 渲染热路径、缓存、性能约束                               |
| [testing.md](testing.md)               | 构建、静态检查、单测、真机调试与回归清单                 |
| [release.md](release.md)               | 如何发版，发版流程与注意事项                             |

文档名称需与内容匹配，如有新内容添加但与已有文档名称不匹配，则新建一个文档。

## 约定

- 文档语言使用“现在时”，只写当前事实；其他的，诸如改动历史、被否掉的方案、经验教训，都放在
  [`.agents/notes/`](../.agents/notes/README.md)。
- 文档中引用的文件名、类名、函数名等，如果失效则就地修改，确保文档实时反应仓库代码的真实情况。
