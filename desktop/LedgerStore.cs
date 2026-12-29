using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

[ComVisible(true), InterfaceType(ComInterfaceType.InterfaceIsIDispatch)]
public interface ILedgerStore
{
    string Read();
    bool Write(string expectedJson, string newJson);
    string ReadPrevious();
}

// 只公开账本接口，页面不能指定文件路径。
[ComVisible(true), ClassInterface(ClassInterfaceType.None), ComDefaultInterface(typeof(ILedgerStore))]
public sealed class LedgerStore : ILedgerStore
{
    private readonly string file;
    private readonly string history;
    private static readonly Encoding Utf8 = new UTF8Encoding(false, true);
    private const int Keep = 10;
    private const string Stamp = "'ledger-'yyyyMMdd-HHmmss-fffffff'.json'";

    internal LedgerStore(string folder)
    {
        file = Path.Combine(folder, "ledger.json");
        history = Path.Combine(folder, "history");
    }

    private static string Load(string path)
    {
        using (var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete))
        using (var reader = new StreamReader(stream, Utf8))
        {
            string value = reader.ReadToEnd();
            // 空字符串只表示从未建账，已存在的零字节文件必须触发前端损坏保护。
            return value.Length == 0 ? " " : value;
        }
    }

    public string Read()
    {
        try { return Load(file); }
        catch (FileNotFoundException) { return ""; }
        catch (DirectoryNotFoundException) { return ""; }
    }

    private string[] Snapshots()
    {
        if (!Directory.Exists(history)) return new string[0];
        return Directory.GetFiles(history, "ledger-*.json")
            .Where(path => Regex.IsMatch(Path.GetFileName(path), @"^ledger-\d{8}-\d{6}-\d{7}\.json$"))
            .OrderByDescending(path => path, StringComparer.Ordinal).ToArray();
    }

    public string ReadPrevious()
    {
        var previous = Snapshots().FirstOrDefault();
        return previous == null ? "" : Load(previous);
    }

    private string NextSnapshot()
    {
        DateTime time = DateTime.UtcNow;
        DateTime last;
        var latest = Snapshots().FirstOrDefault();
        // 系统时钟回拨或快速连记时，按写入先后保留最近的版本。
        if (latest != null && DateTime.TryParseExact(Path.GetFileName(latest), Stamp, CultureInfo.InvariantCulture,
            DateTimeStyles.None, out last) && time <= last) time = last.AddTicks(1);
        return Path.Combine(history, time.ToString(Stamp, CultureInfo.InvariantCulture));
    }

    public bool Write(string expectedJson, string newJson)
    {
        if (String.IsNullOrWhiteSpace(newJson) || !newJson.StartsWith("{") || !newJson.EndsWith("}"))
            throw new ArgumentException("账本格式无效");

        Directory.CreateDirectory(history);
        // 不同 WebView 配置不共享 Web Locks。让同一路径的独占锁覆盖比较与替换全过程。
        using (AcquireLock())
        {
            string original = Read();
            if (original != expectedJson) return false;
            if (original == newJson) return true;
            string temp = file + "." + Guid.NewGuid().ToString("N");
            try
            {
                using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    var bytes = Utf8.GetBytes(newJson);
                    stream.Write(bytes, 0, bytes.Length);
                    stream.Flush(true);
                }
                if (original == "") File.Move(temp, file);
                else File.Replace(temp, file, NextSnapshot());
            }
            finally { File.Delete(temp); }
            // 已提交的保存不能因旧快照清理失败而误报写入失败。
            try { foreach (var path in Snapshots().Skip(Keep)) File.Delete(path); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            return true;
        }
    }

    private FileStream AcquireLock()
    {
        for (int attempt = 0; ; attempt++)
        {
            try { return File.Open(file + ".lock", FileMode.OpenOrCreate, FileAccess.Write, FileShare.None); }
            catch (IOException)
            {
                if (attempt >= 40) throw;
                Thread.Sleep(25);
            }
        }
    }
}
