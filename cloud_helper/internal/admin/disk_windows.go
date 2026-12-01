//go:build windows

package admin

import (
	"path/filepath"

	"golang.org/x/sys/windows"
)

// DiskFreeBytes returns available bytes for the volume containing path.
func DiskFreeBytes(path string) uint64 {
	target := path
	if target == "" || target == ":memory:" {
		target = "."
	}
	abs, err := filepath.Abs(target)
	if err != nil {
		return 0
	}
	ptr, err := windows.UTF16PtrFromString(abs)
	if err != nil {
		return 0
	}
	var freeBytesAvailable uint64
	if err := windows.GetDiskFreeSpaceEx(ptr, &freeBytesAvailable, nil, nil); err != nil {
		return 0
	}
	return freeBytesAvailable
}
