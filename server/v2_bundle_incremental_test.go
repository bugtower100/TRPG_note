package main

import (
	"errors"
	"testing"

	"gorm.io/gorm"
)

func TestBundleUpdatesOnlyChangedCollections(t *testing.T) {
	db := openMigrationTestDB(t)
	const id = "incremental"
	b := defaultV2Bundle(id)
	b.Characters = []map[string]any{{"id": "c", "name": "Alice"}}
	b.MindMaps = []map[string]any{{"id": "whiteboard"}}
	first, err := saveV2CampaignBundle(db, id, V2CampaignBundleUpdateRequest{Bundle: b})
	if err != nil {
		t.Fatal(err)
	}
	reads, writes := 0, 0
	db.Callback().Query().After("gorm:query").Register("count:read", func(*gorm.DB) { reads++ })
	db.Callback().Update().After("gorm:update").Register("count:write", func(*gorm.DB) { writes++ })
	b.Characters[0]["name"] = "Bob"
	req := V2CampaignBundleUpdateRequest{ExpectedVersion: first.Version, Bundle: b}
	saved, err := saveV2CampaignBundle(db, id, req)
	if err != nil {
		t.Fatal(err)
	}
	if reads != 1 || writes != 1 {
		t.Fatalf("rename: %d queries, %d updates", reads, writes)
	}
	var board V2CampaignDocument
	if err := db.First(&board, "id = ?", bundleDocumentID(id, "mind_maps")).Error; err != nil || board.Version != first.Version {
		t.Fatalf("unrelated document changed: %#v %v", board, err)
	}
	var conflict *V2BundleConflictError
	if _, err := saveV2CampaignBundle(db, id, req); !errors.As(err, &conflict) || conflict.Current.Version != saved.Version || conflict.Current.Bundle.Characters[0]["name"] != "Bob" {
		t.Fatalf("missing current snapshot on conflict: %v", err)
	}
	b.Characters = nil
	if _, err := saveV2CampaignBundle(db, id, V2CampaignBundleUpdateRequest{ExpectedVersion: saved.Version, Bundle: b}); err != nil {
		t.Fatal(err)
	}
	bin, err := loadRecycleBin(db, id)
	if err != nil || len(bin.Items) != 1 || bin.Items[0].Entity["name"] != "Bob" {
		t.Fatalf("deleted character not recycled: %#v %v", bin, err)
	}
}
