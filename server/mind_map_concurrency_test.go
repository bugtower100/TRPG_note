package main

import (
	"errors"
	"path/filepath"
	"sync"
	"testing"

	"gorm.io/gorm/logger"
)

func TestMindMapConcurrentHistoryRejectsStaleVersion(t *testing.T) {
	for _, existing := range []bool{false, true} {
		t.Run(map[bool]string{false: "new", true: "existing"}[existing], func(t *testing.T) {
			db := openDB(Config{DBPath: filepath.Join(t.TempDir(), "history.db")})
			db.Logger = logger.Default.LogMode(logger.Silent)
			sqlDB, _ := db.DB()
			defer sqlDB.Close()
			const id = "history-concurrent"
			if existing {
				if err := saveMindMapHistoryDocument(db, id, defaultMindMapHistoryDocument(id)); err != nil {
					t.Fatal(err)
				}
			}
			start := make(chan struct{})
			results := make(chan error, 2)
			for _, name := range []string{"first", "second"} {
				go func(name string) {
					<-start
					_, err := updateMindMapHistoryDocument(db, id, MindMapHistoryUpdateRequest{
						ExpectedVersion: 1,
						Histories: map[string]MindMapHistoryState{
							name: {Past: []map[string]any{{"id": name}}},
						},
					})
					results <- err
				}(name)
			}
			close(start)
			successes, conflicts := 0, 0
			for range 2 {
				err := <-results
				var conflict *MindMapHistoryConflictError
				if err == nil {
					successes++
				} else if errors.As(err, &conflict) && conflict.Current.Version == 2 {
					conflicts++
				} else {
					t.Fatalf("unexpected result: %v", err)
				}
			}
			if successes != 1 || conflicts != 1 {
				t.Fatalf("successes=%d conflicts=%d, want one of each", successes, conflicts)
			}
		})
	}
}

func TestMindMapBundleAndHistoryConcurrentSaves(t *testing.T) {
	db := openDB(Config{DBPath: filepath.Join(t.TempDir(), "concurrent.db")})
	db.Logger = logger.Default.LogMode(logger.Silent)
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	const id = "bundle-history"
	bundle := defaultV2Bundle(id)
	bundle.MindMaps = []map[string]any{{"id": "map", "nodes": []any{map[string]any{"id": "root"}}}}
	var wg sync.WaitGroup
	for worker := range 2 {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			version := 1
			for range 40 {
				if worker == 0 {
					saved, err := saveV2CampaignBundle(db, id, V2CampaignBundleUpdateRequest{ExpectedVersion: version, Bundle: bundle})
					if err != nil {
						t.Errorf("bundle save: %v", err)
						return
					}
					version = saved.Version
				} else {
					saved, err := updateMindMapHistoryDocument(db, id, MindMapHistoryUpdateRequest{
						ExpectedVersion: version,
						Histories:       map[string]MindMapHistoryState{"map": {Past: []map[string]any{{"id": "map"}}}},
					})
					if err != nil {
						t.Errorf("history save: %v", err)
						return
					}
					version = saved.Version
				}
			}
		}(worker)
	}
	wg.Wait()
	loaded, err := loadV2CampaignBundle(db, id)
	if err != nil {
		t.Fatal(err)
	}
	requireSameJSON(t, loaded.Bundle.MindMaps, bundle.MindMaps)
	if loaded.Version != 41 {
		t.Fatalf("bundle version=%d, want 41", loaded.Version)
	}
	history, err := loadMindMapHistoryDocument(db, id)
	if err != nil {
		t.Fatal(err)
	}
	if history.Version != 41 || len(history.Histories["map"].Past) != 1 {
		t.Fatalf("unexpected history: %#v", history)
	}
}
