# What `transcript.pl find` does, for Windows: prints {pid, config} of the first Claude Code started
# in a Herdr terminal. The terminal is told by HC_TERMINAL_ID in the program's environment, which
# Windows keeps in the program's own memory: a parent process would not do, as Git Bash leaves none.
param([string]$Terminal, [string]$Home_)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Env {
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr at, byte[] into, IntPtr size, out IntPtr read);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int what, IntPtr[] info, int size, out int got);
  static long Pointer(IntPtr h, long at) {
    var b = new byte[8]; IntPtr n;
    return ReadProcessMemory(h, (IntPtr)at, b, (IntPtr)8, out n) ? BitConverter.ToInt64(b, 0) : 0;
  }
  // The NAME=value strings of a 64-bit program, or none when it can't be read.
  public static string[] Of(int pid) {
    var none = new string[0];
    IntPtr h = OpenProcess(0x0410, false, pid);
    if (h == IntPtr.Zero) return none;
    try {
      var info = new IntPtr[6]; int got; IntPtr n;
      if (NtQueryInformationProcess(h, 0, info, 48, out got) != 0) return none;
      long parameters = Pointer(h, (long)info[1] + 0x20);
      long at = Pointer(h, parameters + 0x80), size = Pointer(h, parameters + 0x3F0);
      if (at == 0 || size <= 0 || size > 4000000) return none;
      var b = new byte[size];
      return ReadProcessMemory(h, (IntPtr)at, b, (IntPtr)size, out n) ? Encoding.Unicode.GetString(b).Split('\0') : none;
    } finally { CloseHandle(h); }
  }
}
'@
$found = foreach ($p in Get-Process claude -ErrorAction SilentlyContinue) {
  $env_ = [Env]::Of($p.Id)
  if ($env_ -cnotcontains "HC_TERMINAL_ID=$Terminal") { continue }
  $config = ($env_ | Where-Object { $_ -like 'CLAUDE_CONFIG_DIR=*' } | Select-Object -First 1) -replace '^[^=]*='
  if (-not $config) { $config = "$Home_\.claude" }
  if (Test-Path -LiteralPath "$config\sessions\$($p.Id).json") { [pscustomobject]@{ pid = $p.Id; config = $config -replace '\\', '/'; at = $p.StartTime } }
}
$first = $found | Sort-Object at | Select-Object -First 1
if ($first) { $first | Select-Object pid, config | ConvertTo-Json -Compress } else { '{}' }
