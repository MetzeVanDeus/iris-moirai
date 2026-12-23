# Native multi-select folder dialog. Prints one path per line, nothing when cancelled.
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class Dialog {}
[ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IItem {
  void BindToHandler(IntPtr a, ref Guid b, ref Guid c, out IntPtr d); void GetParent(out IItem p);
  void GetDisplayName(uint f, [MarshalAs(UnmanagedType.LPWStr)] out string n); }
[ComImport, Guid("b63ea76d-1f85-456f-a19c-48159efa858b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IItems {
  void BindToHandler(IntPtr a, ref Guid b, ref Guid c, out IntPtr d); void GetPropertyStore(int f, ref Guid g, out IntPtr p);
  void GetPropertyDescriptionList(IntPtr k, ref Guid g, out IntPtr p); void GetAttributes(int f, uint m, out uint a);
  void GetCount(out uint c); void GetItemAt(uint i, out IItem item); }
[ComImport, Guid("d57c7288-d4ad-4768-be02-9d969532d960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IOpen {
  [PreserveSig] int Show(IntPtr owner); void SetFileTypes(uint c, IntPtr t); void SetFileTypeIndex(uint i); void GetFileTypeIndex(out uint i);
  void Advise(IntPtr e, out uint c); void Unadvise(uint c); void SetOptions(uint o); void GetOptions(out uint o);
  void SetDefaultFolder(IItem i); void SetFolder(IItem i); void GetFolder(out IItem i); void GetCurrentSelection(out IItem i);
  void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string n); void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string n);
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string t); void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string t);
  void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string t); void GetResult(out IItem i); void AddPlace(IItem i, int f);
  void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string e); void Close(int hr); void SetClientGuid(ref Guid g);
  void ClearClientData(); void SetFilter(IntPtr f); void GetResults(out IItems r); void GetSelectedItems(out IItems r); }
public static class Picker {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  public static void Run() {
    var d = (IOpen)new Dialog(); uint o; d.GetOptions(out o);
    d.SetOptions(o | 0x20 | 0x200 | 0x40 | 0x800);
    d.SetTitle("Choose the folders IRIS should show"); d.SetOkButtonLabel("Add to IRIS");
    if (d.Show(GetForegroundWindow()) != 0) return;
    IItems r; d.GetResults(out r); uint n; r.GetCount(out n);
    for (uint i = 0; i < n; i++) { IItem it; r.GetItemAt(i, out it); string s; it.GetDisplayName(0x80058000, out s); Console.WriteLine(s); }
  } }
'@
[Picker]::Run()
