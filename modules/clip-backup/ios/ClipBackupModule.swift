import ExpoModulesCore

// Links spec C3 (2026-12-16): a phone clip is the only copy Culprit holds, and the PM ruled
// the clips folder out of the iPhone backup. expo-file-system cannot set the flag, so this is
// the one call that does. Setting it on the folder covers every file in it (Apple's own
// guidance for a directory); the JS side sets it again whenever it makes the folder.
public class ClipBackupModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ClipBackup")

    // Sets the flag and reads it back; returns what the read-back says.
    Function("excludeFromBackup") { (path: String) throws -> Bool in
      var url = try ClipBackupModule.fileURL(path)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try url.setResourceValues(values)
      url.removeAllCachedResourceValues()
      let read = try url.resourceValues(forKeys: [.isExcludedFromBackupKey])
      return read.isExcludedFromBackup ?? false
    }

    Function("isExcludedFromBackup") { (path: String) throws -> Bool in
      let url = try ClipBackupModule.fileURL(path)
      let read = try url.resourceValues(forKeys: [.isExcludedFromBackupKey])
      return read.isExcludedFromBackup ?? false
    }
  }

  // expo-file-system hands over `file://` URIs; a bare path is accepted too.
  static func fileURL(_ path: String) throws -> URL {
    if path.hasPrefix("file://") {
      guard let url = URL(string: path) else { throw ClipBackupPathException(path) }
      return url
    }
    return URL(fileURLWithPath: path)
  }
}

final class ClipBackupPathException: GenericException<String> {
  override var reason: String {
    "Not a file path"
  }
}
