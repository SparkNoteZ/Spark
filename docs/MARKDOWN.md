# Spark Markdown

Standard Markdown and GFM tables, tasks, strikethrough, links and footnotes are supported. Raw HTML is sanitized. Use YAML frontmatter between triple dashes for query fields.

- [[Note]] and [[path/Note|Alias]] resolve to notes. Explicit paths take precedence and ambiguous bare names prompt for a choice.
- ![[Note]], ![[Attachments/image.png|Caption|480]] and ![[paper.pdf#page=3]] embed local content.
- $x$ is inline math. Use paired double-dollar delimiters on separate lines for a display equation. In Live, type one dollar to start an inline pair. Create a display equation from the toolbar or with /latex.
- > [!warning] Title starts a callout. Prefix body lines with >.
- [^ref] references a definition beginning with [^ref]: on its own line.
- Use a fenced block tagged mermaid for diagrams. Code fences may specify x86, x86-64, arm, aarch64, riscv, mips or a Shiki language.

Explicit block directives override word counting.

```markdown
::: {dir=rtl align=center}
متن فارسی
:::
```

Use a spark-db fenced block for editable JSON data.

```spark-db
{"columns":[{"name":"Ready","type":"checkbox"}],"rows":[{"Ready":false}]}
```

Use spark-query to project note metadata. An empty path includes the whole vault. Column types include text, number, date, checkbox, link, select and multiple. Choice columns accept an options array of strings.

```spark-query
{"path":"Projects/","columns":[{"name":"status","type":"select","options":["New","Done"]}]}
```
