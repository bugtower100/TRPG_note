package main

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

const starshipSheet = `{
	"name":"星辰","system":"starship",
	"payload":{"base":{"notes":"舰桥"},"custom":{
		"extra":{"rank":"船长","power":7},
		"noteSource":{"label":"资料","href":"#trpg-pdf/log/1:10:25"},
		"sheetTemplate":{"id":"pilot","system":"starship","name":"领航员","revision":"1",
			"template":{"bindings":{"动力":"extra.power"},"defaults":{"extra.rank":"水手","extra.power":1},
			"groups":[{"title":"舰船","columns":2,"fields":[
				{"key":"rank","type":"text","label":"职位"},
				{"key":"speed","type":"calculated","label":"航速","sum":["extra.power"],"offset":2,"divideBy":2},
				{"key":"power","type":"number","label":"动力"}
			]}]}
		}
	}}
}`

func TestCustomSheetRoutes(t *testing.T) {
	db, router := collaborationTestServer(t, nil)
	registerCharacterSheetRoutes(router.Group("/api/campaigns"), db)
	request := func(method, path, body string, status int) []byte {
		t.Helper()
		rec := collaborationRequest(router, "gm", method, "character-sheets"+path, body)
		if rec.Code != status {
			t.Fatalf("%s %s got %d, want %d: %s", method, path, rec.Code, status, rec.Body)
		}
		return rec.Body.Bytes()
	}
	var doc CharacterSheetDocument
	if err := json.Unmarshal(request("POST", "", starshipSheet, 200), &doc); err != nil {
		t.Fatal(err)
	}
	path := "/" + doc.ID
	var list []CharacterSheetSummary
	if err := json.Unmarshal(request("GET", "", "", 200), &list); err != nil || len(list) != 1 || list[0].System != "starship" {
		t.Fatalf("list: %+v %v", list, err)
	}
	update := func(raw string, status int) {
		t.Helper()
		request("PUT", path, `{"sheet":`+raw+`}`, status)
	}
	update(strings.Replace(starshipSheet, `"power":7`, `"power":0`, 1), 200)
	update(strings.Replace(starshipSheet, `"动力"}`, `"能量"}`, 1), 400)
	update(strings.ReplaceAll(starshipSheet, "starship", "other"), 400)
	update(`{"system":"coc7","payload":{"coc7":{}}}`, 400)
	update(`{"system":"starship","payload":{"custom":{"extra":{}}}}`, 400)
	request("POST", "/import-text/preview", `{"systemHint":"starship","text":".st 力量50"}`, 400)
	var loaded CharacterSheetDocument
	if err := json.Unmarshal(request("GET", path, "", 200), &loaded); err != nil {
		t.Fatal(err)
	}
	doc.Payload.Custom["extra"].(map[string]any)["power"] = float64(0)
	if loaded.System != "starship" || loaded.Version != 2 || !reflect.DeepEqual(loaded.Payload, doc.Payload) {
		t.Fatalf("unexpected edit: %+v", loaded)
	}
	request("DELETE", path, "", 204)
	request("GET", path, "", 404)
	for _, system := range []string{"all", "base", "custom", "X-10_v2"} {
		var card CharacterSheetDocument
		body := strings.ReplaceAll(starshipSheet, "starship", system)
		if err := json.Unmarshal(request("POST", "", body, 200), &card); err != nil || card.System != system || card.Payload.Custom == nil {
			t.Fatalf("system %q was not preserved: %+v %v", system, card, err)
		}
	}
	if err := json.Unmarshal(request("POST", "", `{"name":"旧卡"}`, 200), &doc); err != nil || doc.System != "coc7" {
		t.Fatalf("legacy default: %+v %v", doc, err)
	}
	path = "/" + doc.ID
	update(starshipSheet, 400)
	update(`{"system":"dnd5e","payload":{"coc7":{}}}`, 400)
	update(`{"system":"coc7","payload":{"coc7":{"sheetTemplate":{"system":"starship"}}}}`, 400)
	update(`{"system":"dnd5e","payload":{"dnd5e":{"level":2}}}`, 200)
}

func TestCustomSheetRejectsInvalidData(t *testing.T) {
	db, router := collaborationTestServer(t, nil)
	registerCharacterSheetRoutes(router.Group("/api/campaigns"), db)
	for _, change := range [][2]string{
		{"starship", "a.b"}, {"starship", "toString"}, {"starship", "coc7"}, {"starship", strings.Repeat("x", 65)},
		{`"id":"pilot"`, `"id":"constructor"`}, {`"id":"pilot","system":"starship"`, `"id":"pilot","system":"other"`},
		{`"sheetTemplate"`, `"broken"`}, {`"base":`, `"dnd5e":{},"base":`}, {`"groups":`, `"groups":[],"old":`},
		{`"columns":2`, `"columns":1.5`}, {`"noteSource":`, `"noteSource":false,"old":`},
		{`"power":7`, `"power":"7"`}, {`"rank":"船长",`, ""}, {`"power":7`, `"power":7,"speed":9`},
		{`"type":"number"`, `"type":"boolean"`}, {`"key":"speed"`, `"key":"rank"`},
		{`"sum":["extra.power"]`, `"sum":["extra.rank"]`}, {`"divideBy":2`, `"divideBy":0`},
		{`"extra.power":1`, `"extra.power":"1"`}, {`"动力":"extra.power"`, `"动力":"stats.str"`},
	} {
		body := strings.ReplaceAll(starshipSheet, change[0], change[1])
		rec := collaborationRequest(router, "gm", "POST", "character-sheets", body)
		if rec.Code != 400 {
			t.Errorf("got %d for change %q", rec.Code, change)
		}
	}
}

func TestCustomSheetPackageAndBackup(t *testing.T) {
	base, db, router := backupTestServer(t)
	campaign, err := createV2Campaign(db, "gm", "gm", "舰队", "")
	if err != nil {
		t.Fatal(err)
	}
	id := campaign.Summary.ID
	var req CharacterSheetCreateRequest
	if err := json.Unmarshal([]byte(starshipSheet), &req); err != nil {
		t.Fatal(err)
	}
	original, err := createCharacterSheet(db, id, "gm", "gm", req)
	if err != nil {
		t.Fatal(err)
	}
	archive := backupRequest(t, router, "gm", "/campaigns/"+id+"/export", nil, "", 200)
	// Overwrite by name should preserve the original when a different edition
	// of the template is bundled, even if its system and ID are identical.
	var incoming CharacterSheetDocument
	if err := json.Unmarshal([]byte(strings.Replace(starshipSheet, `"revision":"1"`, `"revision":"2"`, 1)), &incoming); err != nil {
		t.Fatal(err)
	}
	incoming.ID = "incoming"
	pack := prepPackageContent{CharacterSheets: []CharacterSheetDocument{incoming}}
	result, err := importPrepContent(db, base, id, "gm", "gm", pack, nil, "overwrite")
	if err != nil || result.AddedCount != 1 || result.OverwrittenCount != 0 {
		t.Fatalf("incompatible import: %+v %v", result, err)
	}
	sheets, err := loadAllCharacterSheets(db, id)
	if err != nil || len(sheets) != 2 {
		t.Fatalf("merged sheets: %+v %v", sheets, err)
	}
	for _, sheet := range sheets {
		if sheet.ID != original.ID && (sheet.System != incoming.System || !reflect.DeepEqual(sheet.Payload.Custom, incoming.Payload.Custom)) {
			t.Fatalf("merged custom sheet changed: %+v", sheet)
		}
	}
	repeat := preferredPrepIDs(prepPackageContent{CharacterSheets: []CharacterSheetDocument{incoming}}, prepPackageContent{CharacterSheets: sheets})
	if matched := repeat[entityMapKey("characterSheets", incoming.ID)]; matched == "" || matched == original.ID {
		t.Fatal("repeat import should match the copy with the same template")
	}
	// Full restore replaces the entire set with the archived edition and values.
	backupRequest(t, router, "gm", "/import", archive, "overwrite", 200)
	docs, err := loadBackupCampaignDocuments(db, id)
	if err != nil || len(docs.CharacterSheets) != 1 {
		t.Fatalf("restored sheets: %+v %v", docs, err)
	}
	restored := docs.CharacterSheets[0]
	if restored.ID != original.ID || restored.System != original.System || !reflect.DeepEqual(restored.Payload, original.Payload) {
		t.Fatalf("restored sheet changed: %+v", restored)
	}
	delete(restored.Payload.Custom, "sheetTemplate")
	if docs.valid() {
		t.Fatal("backup accepted a custom sheet missing its template")
	}
}
