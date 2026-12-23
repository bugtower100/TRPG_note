package main

import (
	"encoding/json"
	"time"

	"gorm.io/gorm"
)

type KV struct {
	Key       string `gorm:"primaryKey;size:255"`
	Value     string `gorm:"type:text"`
	Version   int    `gorm:"not null;default:1"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

func kvLoadJSON[T any](db *gorm.DB, key string, out *T) (bool, *KV, error) {
	var item KV
	if err := db.First(&item, "key = ?", key).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return false, nil, nil
		}
		return false, nil, err
	}
	if err := json.Unmarshal([]byte(item.Value), out); err != nil {
		return false, &item, err
	}
	return true, &item, nil
}

func kvSaveJSON(db *gorm.DB, key string, value any) (*KV, error) {
	data, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	var item KV
	if err := db.First(&item, "key = ?", key).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			item = KV{Key: key, Value: string(data), Version: 1}
			if err := db.Create(&item).Error; err != nil {
				return nil, err
			}
			return &item, nil
		}
		return nil, err
	}
	item.Value = string(data)
	item.Version++
	if err := db.Save(&item).Error; err != nil {
		return nil, err
	}
	return &item, nil
}
