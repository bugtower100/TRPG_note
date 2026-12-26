package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func collaborationTestServer(t *testing.T, lease *TeamNoteLease) (*gorm.DB, *gin.Engine) {
	t.Helper()
	db := openDB(Config{DBPath: filepath.Join(t.TempDir(), "test.db")})
	sqlDB, _ := db.DB()
	t.Cleanup(func() { sqlDB.Close() })
	router := gin.New()
	router.Use(testIdentity)
	group := router.Group("/api/campaigns")
	registerTeamNoteRoutes(group, db)
	registerSessionTaskRoutes(group, db)
	registerCampaignShareRoutes(group, db)
	for key, value := range map[string]any{
		campaignConfigKey("c"): CampaignConfigDoc{
			CampaignID: "c", OwnerUserID: "gm",
			Members: []CampaignMember{
				{UserID: "gm", Role: campaignRoleGM},
				{UserID: "helper", Role: campaignRoleAssistantGM},
				{UserID: "pl", Role: campaignRolePL},
			},
		},
		teamNoteKey("c", "n"): TeamNoteDoc{ID: "n", CampaignID: "c", Version: 1, ActiveLease: lease},
		taskBoardKey("c"):     SessionTaskBoardDoc{CampaignID: "c", Version: 1, PLCanView: ptrBool(true), PLCanEdit: ptrBool(true), ActiveLease: lease},
		shareIndexKey("c"):    []SharedEntityRecord{{ID: "s", CampaignID: "c", TargetUserID: "pl", Permission: "edit", Scope: "entity", Version: 1, ActiveLease: lease}},
	} {
		if _, err := kvSaveJSON(db, key, value); err != nil {
			t.Fatal(err)
		}
	}
	return db, router
}

func collaborationRequest(router *gin.Engine, user, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/api/campaigns/c/"+path, strings.NewReader(body))
	req.Header.Set("X-TRPG-User-Id", user)
	req.Header.Set("X-TRPG-Username", user)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func TestLeaseExpiryUsesHeartbeatBeforeLegacyStart(t *testing.T) {
	now := time.Now()
	lease := &TeamNoteLease{UserID: "gm", Role: campaignRoleGM, StartedAt: now.Add(-time.Minute).UnixMilli()}
	if leaseExpired(lease) {
		t.Fatal("recent legacy lease should still be active")
	}
	expired := now.Add(-time.Second).UnixMilli()
	lease.ExpiresAt = &expired
	if matchesEditingLease(lease, "gm", &lease.StartedAt) {
		t.Fatal("expired session accepted for renewal")
	}
	active := now.Add(time.Minute).UnixMilli()
	lease.ExpiresAt = &active
	lease.StartedAt = now.Add(-time.Hour).UnixMilli()
	renewed := renewEditingLease(lease, "gm", "GM", campaignRoleGM, now.UnixMilli())
	if !matchesEditingLease(renewed, "gm", &lease.StartedAt) {
		t.Fatal("renewed manager lease expired based on its original start time")
	}
}

func TestCollaborationLeaseExpiryAndConcurrentSave(t *testing.T) {
	for _, test := range []struct{ list, item, save string }{
		{"session-tasks", "session-tasks", "session-tasks"},
		{"team-notes", "team-notes/n", "team-notes/n"},
		{"shares", "shares/s", "shares/s/content"},
	} {
		t.Run(test.list, func(t *testing.T) {
			legacy := &TeamNoteLease{UserID: "gm", Role: campaignRoleGM, StartedAt: time.Now().Add(-11 * time.Minute).UnixMilli()}
			db, router := collaborationTestServer(t, legacy)
			request := func(user, method, path, body string, want int) string {
				t.Helper()
				rec := collaborationRequest(router, user, method, path, body)
				if rec.Code != want {
					t.Fatalf("%s %s: got %d, want %d: %s", method, path, rec.Code, want, rec.Body)
				}
				return rec.Body.String()
			}
			if strings.Contains(request("gm", "GET", test.list, "", 200), "activeLease") {
				t.Fatal("expired legacy lease is still visible")
			}
			old := fmt.Sprintf(`{"leaseStartedAt":%d,"expectedVersion":1}`, legacy.StartedAt)
			request("gm", "PUT", test.save, old, 409)
			checkRenewal := func(body string, startedAt int64, before int64) int64 {
				t.Helper()
				var doc struct{ ActiveLease *TeamNoteLease }
				if err := json.Unmarshal([]byte(body), &doc); err != nil {
					t.Fatal(err)
				}
				lock := doc.ActiveLease
				if lock == nil || lock.UserID != "helper" || lock.Role != campaignRoleAssistantGM || lock.ExpiresAt == nil ||
					*lock.ExpiresAt < before+(10*time.Minute).Milliseconds() || *lock.ExpiresAt > time.Now().Add(10*time.Minute).UnixMilli() ||
					(startedAt != 0 && lock.StartedAt != startedAt) {
					t.Fatalf("wrong lease after start, refresh or save: %s", body)
				}
				return lock.StartedAt
			}
			before := time.Now().UnixMilli()
			started := checkRenewal(request("helper", "POST", test.item+"/lease/start", "{}", 200), 0, before)
			body := fmt.Sprintf(`{"expectedVersion":1,"leaseStartedAt":%d}`, started)
			request("pl", "POST", test.item+"/lease/start", "{}", 409)
			request("gm", "PUT", test.save, old, 409)
			request("helper", "PUT", test.save, old, 409)
			before = time.Now().UnixMilli()
			checkRenewal(request("helper", "POST", test.item+"/lease/refresh", body, 200), started, before)

			before = time.Now().UnixMilli()
			results := make(chan *httptest.ResponseRecorder, 2)
			start := make(chan struct{})
			for range 2 {
				go func() {
					<-start
					results <- collaborationRequest(router, "helper", "PUT", test.save, body)
				}()
			}
			close(start)
			saved, conflict := <-results, <-results
			if saved.Code != 200 {
				saved, conflict = conflict, saved
			}
			if saved.Code != 200 || conflict.Code != 409 || !strings.Contains(conflict.Body.String(), "version_conflict") {
				t.Fatalf("expected one save and one version conflict: %d %s, %d %s", saved.Code, saved.Body, conflict.Code, conflict.Body)
			}
			checkRenewal(saved.Body.String(), started, before)
			versions, err := loadVersionIndex(db, "c")
			if err != nil || len(versions) != 1 {
				t.Fatalf("expected one version, got %d: %v", len(versions), err)
			}
			request("helper", "POST", test.item+"/lease/end", body, 204)
			request("helper", "PUT", test.save, fmt.Sprintf(`{"expectedVersion":2,"leaseStartedAt":%d}`, started), 409)
			request("pl", "POST", test.item+"/lease/start", "{}", 200)
		})
	}
}

func TestTaskBoardReadsDoNotRewriteEmptyLease(t *testing.T) {
	db, router := collaborationTestServer(t, nil)
	for range 2 {
		if rec := collaborationRequest(router, "gm", "GET", "session-tasks", ""); rec.Code != 200 {
			t.Fatalf("read: %d %s", rec.Code, rec.Body)
		}
	}
	var doc SessionTaskBoardDoc
	if ok, item, err := kvLoadJSON(db, taskBoardKey("c"), &doc); err != nil || !ok || item.Version != 1 {
		t.Fatalf("task board rewritten on read: %+v %v", item, err)
	}
}

func TestTaskBoardStartsFromCampaignTasksOnlyOnce(t *testing.T) {
	for _, first := range []string{"GET", "POST"} {
		t.Run(first, func(t *testing.T) {
			db, router := collaborationTestServer(t, nil)
			if err := db.Delete(&KV{}, "key = ?", taskBoardKey("c")).Error; err != nil {
				t.Fatal(err)
			}
			tasks := []SessionTaskItem{{ID: "t1", Title: "old", Assignee: "Alice"}}
			if err := saveV2CampaignDocument(db, "c", "session_tasks", tasks, 4); err != nil {
				t.Fatal(err)
			}
			path := "session-tasks"
			if first == "POST" {
				path += "/lease/start"
			}
			rec := collaborationRequest(router, "gm", first, path, "{}")
			var board SessionTaskBoardDoc
			if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &board) != nil || len(board.Tasks) != 1 ||
				board.Tasks[0].ID != "t1" || len(board.Tasks[0].Tags) != 1 || board.Tasks[0].Tags[0] != "Alice" {
				t.Fatalf("missing campaign task: %d %s", rec.Code, rec.Body)
			}
			if err := saveV2CampaignDocument(db, "c", "session_tasks", []SessionTaskItem{}, 5); err != nil {
				t.Fatal(err)
			}
			rec = collaborationRequest(router, "gm", "GET", "session-tasks", "")
			if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"id":"t1"`) {
				t.Fatalf("existing board overwritten by campaign: %d %s", rec.Code, rec.Body)
			}
		})
	}
}
