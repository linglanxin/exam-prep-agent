//go:build !windows

package admin

import (
	"path/filepath"
	"syscall"
)

// DiskFreeBytes returns available bytes for the filesystem containing path.
func DiskFreeBytes(path string) uint64 {
	target := path
	if target == "" || target == ":memory:" {
		target = "/"
	}
	probe := filepath.Dir(target)
	var stat syscall.Statfs_t
	if err := syscall.Statfs(probe, &stat); err != nil {
		if err := syscall.Statfs("/", &stat); err != nil {
			return 0
		}
	}
	return stat.Bavail * uint64(stat.Bsize)
}
