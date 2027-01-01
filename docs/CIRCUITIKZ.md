# Drawing circuits in Spark

Type `/` on an empty line, search for `circuit` or `مدار` and choose **CircuitikZ**. The editor opens an RC circuit with a live preview. Change `100 nF` to `220 nF` and press Enter to insert it. Use Shift+Enter for another line. Click the diagram to edit the source again.

For Markdown import, keep the display math delimiters on separate lines. When editing inside Spark's formula field, paste only the lines between them.

```latex
$$
\begin{circuitikz}[american]
  \draw (0,3) to[V,l_=5 V] (0,0);
  \draw (0,3) to[R,l=1 k\Omega] (4,3)
    to[C,l=100 nF] (4,0) -- (0,0);
  \draw (0,0) node[ground]{};
  \draw (4,3) to[short,*-o] (6,3) node[right]{OUT};
\end{circuitikz}
$$
```

Choose **Export** and select PDF to get vector paths and typeset labels. The packaged app includes the offline TeX runtime.

## Supported syntax

- Choose `[american]` (default) or `[european]`.
- Start each path with `\draw (x,y)`. Add wires with `-- (x,y)` and components with `to[R] (x,y)`. Close a loop with `-- cycle`. End each path with a semicolon.
- Component names are case-sensitive. Use `R`, `C`, `L`, `V`, `I`, `D`, `led`, `zD`, `battery`, `battery1`, `lamp`, `short`, `open`, `switch`, `nos`, `ncs`, `fuse`, `vR`, `resistor`, `capacitor`, `inductor`, `diode`, `vsource`, `isource`, `sV` or `sI`.
- Use one label per component. Examples include `to[R=R_1]`, `to[C,l_=10 nF]`, `to[short,i^=I_1]` and `to[open,v=V_1]`. Use `*` for a filled endpoint and `o` for an open one, as in `*-o`.
- Attach nodes with `node[ground]{}`, `node[vcc]{}`, `node[circ]{}` or `node[ocirc]{}`. Place simple labels with `left`, `right`, `above` or `below`, for example `node[right]{خروجی}`.
- Use absolute coordinates within ±30 cm. Each diagram can contain up to 48 paths, 120 total steps including nodes and 12,000 source characters. Labels can contain up to 60 characters.

Spark accepts this subset of CircuitikZ to keep imported notes safe. Arbitrary LaTeX commands, macros, package imports and relative coordinates are unsupported.
