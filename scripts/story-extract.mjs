import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * Statically extract Storybook stories from a released `*.stories.tsx` file.
 * Nothing is executed: names, descriptions and JSX structure come from the AST.
 */
const text = (node, source) => node.getText(source);
const stringValue = (node) =>
  node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : undefined;
const prop = (object, name) =>
  object?.properties?.find(
    (p) => ts.isPropertyAssignment(p) && p.name?.getText() === name,
  );
const jsdoc = (node, source) => {
  const statement = ts.isVariableDeclaration(node) ? node.parent.parent : node;
  const docs = ts.getJSDocCommentsAndTags(statement).filter(ts.isJSDoc);
  return docs
    .map((doc) =>
      typeof doc.comment === "string"
        ? doc.comment
        : (doc.comment ?? []).map((part) => part.text ?? "").join(""),
    )
    .join("\n")
    .trim();
};

/** Find the JSX element returned by a story `render` function, when it is a plain tree. */
function renderRoot(renderNode) {
  if (!renderNode) return null;
  const fn = ts.isPropertyAssignment(renderNode)
    ? renderNode.initializer
    : ts.isMethodDeclaration(renderNode)
      ? renderNode
      : null;
  if (!fn) return null;
  const body = fn.body;
  if (!body) return null;
  const unwrap = (n) => {
    while (n && ts.isParenthesizedExpression(n)) n = n.expression;
    return n;
  };
  if (ts.isBlock(body)) {
    const ret = body.statements.find(ts.isReturnStatement);
    return unwrap(ret?.expression) ?? null;
  }
  return unwrap(body);
}

/** Plain JSX tree: tag, literal props, children. Dynamic expressions are flagged. */
export function jsxTree(node, source) {
  if (!node) return null;
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const opening = ts.isJsxElement(node) ? node.openingElement : node;
    const props = {};
    for (const attr of opening.attributes.properties) {
      if (!ts.isJsxAttribute(attr)) {
        props["..."] = "spread";
        continue;
      }
      const name = attr.name.getText(source);
      const init = attr.initializer;
      if (!init) props[name] = true;
      else if (ts.isStringLiteral(init)) props[name] = init.text;
      else if (ts.isJsxExpression(init) && init.expression) {
        const e = init.expression;
        if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e))
          props[name] = e.text;
        else if (e.kind === ts.SyntaxKind.TrueKeyword) props[name] = true;
        else if (e.kind === ts.SyntaxKind.FalseKeyword) props[name] = false;
        else if (ts.isNumericLiteral(e)) props[name] = Number(e.text);
        else props[name] = { dynamic: text(e, source) };
      }
    }
    const children = [];
    if (ts.isJsxElement(node))
      for (const child of node.children) {
        if (ts.isJsxText(child)) {
          const value = child.text.replace(/\s+/g, " ").trim();
          if (value) children.push({ text: value });
        } else if (ts.isJsxExpression(child)) {
          if (!child.expression) continue;
          const e = child.expression;
          if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e))
            children.push({ text: e.text });
          else children.push({ dynamic: text(e, source) });
        } else {
          const tree = jsxTree(child, source);
          if (tree) children.push(tree);
        }
      }
    return { tag: opening.tagName.getText(source), props, children };
  }
  if (ts.isJsxFragment(node)) {
    const children = [];
    for (const child of node.children) {
      const tree = jsxTree(child, source);
      if (tree) children.push(tree);
    }
    return { tag: "", props: {}, children };
  }
  return null;
}

export function extractStoryFile(file, root) {
  const code = fs.readFileSync(file, "utf8");
  const source = ts.createSourceFile(
    file,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let title;
  let component;
  const stories = [];
  const names = [...code.matchAll(/export\s+const\s+(\w+)/g)].map((m) => m[1]);
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      const exported = statement.modifiers?.some(
        (m) => m.kind === ts.SyntaxKind.ExportKeyword,
      );
      for (const decl of statement.declarationList.declarations) {
        const id = decl.name.getText(source);
        let init = decl.initializer;
        while (
          init &&
          (ts.isSatisfiesExpression(init) || ts.isAsExpression(init))
        )
          init = init.expression;
        if (id === "meta" && init && ts.isObjectLiteralExpression(init)) {
          title = stringValue(prop(init, "title")?.initializer);
          component = prop(init, "component")?.initializer?.getText(source);
        }
        if (!exported || !init || !ts.isObjectLiteralExpression(init)) continue;
        const docs = prop(init, "parameters")?.initializer;
        const docDescription = docs
          ? stringValue(
              prop(prop(docs, "docs")?.initializer, "description")?.initializer
                ? prop(
                    prop(prop(docs, "docs")?.initializer, "description")
                      .initializer,
                    "story",
                  )?.initializer
                : undefined,
            )
          : undefined;
        stories.push({
          id,
          name: stringValue(prop(init, "name")?.initializer) ?? humanize(id),
          description: (docDescription ?? jsdoc(decl, source)) || "",
          render: jsxTree(renderRoot(prop(init, "render")), source),
          hasArgs: Boolean(prop(init, "args")),
        });
      }
    } else if (
      ts.isExportDeclaration(statement) ||
      ts.isFunctionDeclaration(statement)
    ) {
      continue;
    }
  }
  return {
    source: path.relative(root, file).split(path.sep).join("/"),
    title,
    component,
    names,
    stories,
  };
}
const humanize = (id) =>
  id
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());

export function extractStories(files, root) {
  return files.map((file) => extractStoryFile(file, root));
}
