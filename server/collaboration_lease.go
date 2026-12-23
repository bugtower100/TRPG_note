package main

import (
	"crypto/sha256"
	"sync"
	"time"
)

// Notes, shares and tasks all append to the same campaign version index.
var collaborationLocks [64]sync.Mutex

func lockCollaboration(campaignID string) func() {
	key := sha256.Sum256([]byte(campaignID))
	mu := &collaborationLocks[int(key[0])%len(collaborationLocks)]
	mu.Lock()
	return mu.Unlock
}

type TeamNoteLease struct {
	UserID    string `json:"userId"`
	Username  string `json:"username"`
	Role      string `json:"role"`
	StartedAt int64  `json:"startedAt"`
	ExpiresAt *int64 `json:"expiresAt,omitempty"`
}

const editingLeaseDuration = 10 * time.Minute

func leaseExpired(lease *TeamNoteLease) bool {
	if lease == nil {
		return false
	}
	// Older manager leases only recorded the start of the session.
	expiresAt := lease.StartedAt + editingLeaseDuration.Milliseconds()
	if lease.ExpiresAt != nil {
		expiresAt = *lease.ExpiresAt
	}
	return expiresAt <= time.Now().UnixMilli()
}

func matchesEditingLease(lease *TeamNoteLease, userID string, startedAt *int64) bool {
	return lease != nil && lease.UserID == userID && !leaseExpired(lease) &&
		(startedAt == nil || lease.StartedAt == *startedAt)
}

func renewEditingLease(lease *TeamNoteLease, userID, username, role string, now int64) *TeamNoteLease {
	startedAt := now
	if lease != nil && lease.UserID == userID {
		startedAt = lease.StartedAt
	}
	expiresAt := now + editingLeaseDuration.Milliseconds()
	return &TeamNoteLease{
		UserID:    userID,
		Username:  username,
		Role:      role,
		StartedAt: startedAt,
		ExpiresAt: &expiresAt,
	}
}
