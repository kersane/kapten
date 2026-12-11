// cs-symbols: the declarations in C# files, read with Roslyn's syntax parser only (no project, no
// compilation), so it is fast, needs nothing running and knows all of current C# (records,
// primary constructors, file-scoped namespaces, extension blocks).
//
//   cs-symbols FILE...           the declarations in these files
//   cs-symbols --git DIR         every tracked .cs file in DIR's checkout (git ls-files)
//   cs-symbols --dir DIR         every .cs file under DIR, skipping bin, obj, .git, node_modules
//   --types                      types and namespaces only (no members): smaller, for big searches
//   --tsv                        tab-separated lines instead of JSON (no header):
//                                path, line, col, kind, name, container, signature, endLine
//
// Output: one JSON object per line, in file order then source order:
//   {"path","name","kind","line","col","endLine","container","signature"?}
// `line`/`col` are 1-based; `col` counts UTF-16 code units (as editors and LSP do). `container` is
// the enclosing namespace and types, dotted. `signature` is a method's parameter list.

using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

var files = new List<string>();
var typesOnly = false;
string? root = null;
for (var i = 0; i < args.Length; i++)
{
    switch (args[i])
    {
        case "--types": typesOnly = true; break;
        case "--tsv": Output.Tsv = true; break;
        case "--git" when i + 1 < args.Length: root = args[++i]; files.AddRange(GitFiles(root)); break;
        case "--dir" when i + 1 < args.Length: root = args[++i]; files.AddRange(WalkFiles(root)); break;
        case "-h" or "--help":
            Console.Error.WriteLine("usage: cs-symbols [--types] (FILE... | --git DIR | --dir DIR)");
            return 0;
        default: files.Add(args[i]); break;
    }
}
if (files.Count == 0)
{
    Console.Error.WriteLine("usage: cs-symbols [--types] (FILE... | --git DIR | --dir DIR)");
    return 2;
}

// Files are read and parsed in parallel; their lines are written in the order given.
var options = CSharpParseOptions.Default.WithLanguageVersion(LanguageVersion.Preview).WithDocumentationMode(DocumentationMode.None);
var results = new string[files.Count];
var failed = new ConcurrentBag<string>();
Parallel.For(0, files.Count, i =>
{
    var path = files[i];
    try
    {
        var text = File.ReadAllText(path);
        var tree = CSharpSyntaxTree.ParseText(text, options, path);
        var shown = root != null ? Path.GetRelativePath(root, path).Replace('\\', '/') : path;
        var sb = new StringBuilder();
        Walk(tree.GetRoot(), "", tree, shown, typesOnly, sb);
        results[i] = sb.ToString();
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
        failed.Add($"{path}: {e.Message}");
        results[i] = "";
    }
});

using (var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = false })
{
    foreach (var r in results) stdout.Write(r);
}
foreach (var f in failed) Console.Error.WriteLine(f);
return failed.IsEmpty ? 0 : 1;

static void Walk(SyntaxNode node, string container, SyntaxTree tree, string path, bool typesOnly, StringBuilder sb)
{
    foreach (var child in node.ChildNodes())
    {
        switch (child)
        {
            case BaseNamespaceDeclarationSyntax ns:
            {
                var name = ns.Name.ToString();
                Emit(sb, tree, path, name, "namespace", ns, ns.Name.Span, container, null);
                Walk(ns, Join(container, name), tree, path, typesOnly, sb);
                break;
            }
            case ExtensionBlockDeclarationSyntax ext: // C# 14 `extension(T x) { ... }`: its members only
                if (!typesOnly) Walk(ext, Join(container, "extension" + ext.ParameterList), tree, path, typesOnly, sb);
                break;
            case TypeDeclarationSyntax type: // class, struct, interface, record, record struct
            {
                var name = type.Identifier.Text + Generics(type.TypeParameterList);
                var kind = type switch
                {
                    RecordDeclarationSyntax r => r.ClassOrStructKeyword.IsKind(SyntaxKind.StructKeyword) ? "record struct" : "record",
                    ClassDeclarationSyntax => "class",
                    StructDeclarationSyntax => "struct",
                    InterfaceDeclarationSyntax => "interface",
                    _ => type.Keyword.Text,
                };
                // A primary constructor's parameters, as a record's or class's signature.
                Emit(sb, tree, path, name, kind, type, type.Identifier.Span, container, type.ParameterList?.ToString());
                Walk(type, Join(container, name), tree, path, typesOnly, sb);
                break;
            }
            case EnumDeclarationSyntax e:
            {
                Emit(sb, tree, path, e.Identifier.Text, "enum", e, e.Identifier.Span, container, null);
                if (!typesOnly)
                    foreach (var m in e.Members)
                        Emit(sb, tree, path, m.Identifier.Text, "enum member", m, m.Identifier.Span, Join(container, e.Identifier.Text), null);
                break;
            }
            case DelegateDeclarationSyntax d:
                Emit(sb, tree, path, d.Identifier.Text + Generics(d.TypeParameterList), "delegate", d, d.Identifier.Span, container, d.ParameterList.ToString());
                break;
            case MemberDeclarationSyntax member when !typesOnly:
                Member(member, container, tree, path, sb);
                break;
        }
    }
}

static void Member(MemberDeclarationSyntax member, string container, SyntaxTree tree, string path, StringBuilder sb)
{
    switch (member)
    {
        case MethodDeclarationSyntax m:
            Emit(sb, tree, path, m.Identifier.Text + Generics(m.TypeParameterList), "method", m, m.Identifier.Span, container, Params(m.ParameterList));
            break;
        case ConstructorDeclarationSyntax c:
            Emit(sb, tree, path, c.Identifier.Text, "constructor", c, c.Identifier.Span, container, Params(c.ParameterList));
            break;
        case DestructorDeclarationSyntax d:
            Emit(sb, tree, path, "~" + d.Identifier.Text, "destructor", d, d.Identifier.Span, container, null);
            break;
        case PropertyDeclarationSyntax p:
            Emit(sb, tree, path, p.Identifier.Text, "property", p, p.Identifier.Span, container, null);
            break;
        case IndexerDeclarationSyntax x:
            Emit(sb, tree, path, "this[]", "indexer", x, x.ThisKeyword.Span, container, x.ParameterList.ToString());
            break;
        case EventDeclarationSyntax ev:
            Emit(sb, tree, path, ev.Identifier.Text, "event", ev, ev.Identifier.Span, container, null);
            break;
        case OperatorDeclarationSyntax op:
            Emit(sb, tree, path, "operator " + op.OperatorToken.Text, "operator", op, op.OperatorToken.Span, container, Params(op.ParameterList));
            break;
        case ConversionOperatorDeclarationSyntax cv:
            Emit(sb, tree, path, $"{cv.ImplicitOrExplicitKeyword.Text} operator {cv.Type}", "operator", cv, cv.Type.Span, container, Params(cv.ParameterList));
            break;
        case BaseFieldDeclarationSyntax f: // fields and field-like events: one per variable
        {
            var kind = f is EventFieldDeclarationSyntax ? "event"
                : f.Modifiers.Any(SyntaxKind.ConstKeyword) ? "constant" : "field";
            foreach (var v in f.Declaration.Variables)
                Emit(sb, tree, path, v.Identifier.Text, kind, v, v.Identifier.Span, container, null);
            break;
        }
    }
}

static void Emit(StringBuilder sb, SyntaxTree tree, string path, string name, string kind, SyntaxNode node,
    Microsoft.CodeAnalysis.Text.TextSpan at, string container, string? signature)
{
    var start = tree.GetLineSpan(at).StartLinePosition;
    var end = tree.GetLineSpan(node.Span).EndLinePosition;
    if (Output.Tsv)
    {
        const char tab = '\t';
        sb.Append(path).Append(tab).Append(start.Line + 1).Append(tab).Append(start.Character + 1).Append(tab)
          .Append(kind).Append(tab).Append(name).Append(tab).Append(container).Append(tab)
          .Append(signature == null ? "" : OneLine(signature)).Append(tab).Append(end.Line + 1).Append('\n');
        return;
    }
    using var buffer = new MemoryStream();
    using (var json = new Utf8JsonWriter(buffer))
    {
        json.WriteStartObject();
        json.WriteString("path", path);
        json.WriteString("name", name);
        json.WriteString("kind", kind);
        json.WriteNumber("line", start.Line + 1);
        json.WriteNumber("col", start.Character + 1);
        json.WriteNumber("endLine", end.Line + 1);
        json.WriteString("container", container);
        if (signature != null) json.WriteString("signature", OneLine(signature));
        json.WriteEndObject();
    }
    sb.Append(Encoding.UTF8.GetString(buffer.ToArray())).Append('\n');
}

static string Join(string a, string b) => a.Length == 0 ? b : $"{a}.{b}";
static string Generics(TypeParameterListSyntax? list) => list?.ToString() ?? "";
// Parameter types only: what tells overloads apart, short enough for a list.
static string Params(ParameterListSyntax list) =>
    "(" + string.Join(", ", list.Parameters.Select(p => p.Type?.ToString() ?? p.Identifier.Text)) + ")";
static string OneLine(string s) => string.Join(' ', s.Split((char[])['\r', '\n', '\t', ' '], StringSplitOptions.RemoveEmptyEntries));

static IEnumerable<string> GitFiles(string dir)
{
    var git = new ProcessStartInfo("git", ["-C", dir, "ls-files", "-z", "--", "*.cs"]) { RedirectStandardOutput = true };
    using var p = Process.Start(git)!;
    var output = p.StandardOutput.ReadToEnd();
    p.WaitForExit();
    return output.Split('\0', StringSplitOptions.RemoveEmptyEntries).Select(f => Path.Combine(dir, f));
}

static IEnumerable<string> WalkFiles(string dir)
{
    var skip = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "bin", "obj", ".git", "node_modules" };
    var stack = new Stack<string>([dir]);
    while (stack.Count > 0)
    {
        var d = stack.Pop();
        IEnumerable<string> subdirs, cs;
        try { subdirs = Directory.EnumerateDirectories(d); cs = Directory.EnumerateFiles(d, "*.cs"); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { continue; }
        foreach (var f in cs) yield return f;
        foreach (var s in subdirs) if (!skip.Contains(Path.GetFileName(s))) stack.Push(s);
    }
}

static class Output
{
    public static bool Tsv;
}
