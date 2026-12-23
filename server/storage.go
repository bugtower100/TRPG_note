package main

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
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

func registerStorageRoutes(api *gin.RouterGroup, db *gorm.DB) {
	api.GET("/health", func(c *gin.Context) {
		c.JSON(200, gin.H{"status": "ok"})
	})

	allowedKey := func(k string) bool {
		return strings.HasPrefix(k, "trpg_u_")
	}

	api.GET("/all", func(c *gin.Context) {
		var items []KV
		prefix := c.Query("prefix")
		if prefix == "" {
			c.JSON(400, gin.H{"error": "prefix_required"})
			return
		}
		var err error
		err = db.Where("key LIKE ?", prefix+"%").Find(&items).Error
		if err != nil {
			c.JSON(500, gin.H{"error": "database error"})
			return
		}
		result := make(map[string]string, len(items))
		for _, it := range items {
			result[it.Key] = it.Value
		}
		c.JSON(200, result)
	})

	type putBody struct {
		Value           string `json:"value" binding:"required"`
		ExpectedVersion *int   `json:"expectedVersion,omitempty"`
	}

	api.GET("/:key", func(c *gin.Context) {
		key := c.Param("key")
		if !allowedKey(key) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		var item KV
		if err := db.First(&item, "key = ?", key).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				c.JSON(404, gin.H{"error": "not found"})
				return
			}
			c.JSON(500, gin.H{"error": "database error"})
			return
		}
		c.JSON(200, gin.H{
			"key":       item.Key,
			"value":     item.Value,
			"version":   item.Version,
			"updatedAt": item.UpdatedAt.UnixMilli(),
		})
	})

	api.PUT("/:key", func(c *gin.Context) {
		key := c.Param("key")
		if !allowedKey(key) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		var body putBody
		if err := c.ShouldBindJSON(&body); err != nil {
			c.JSON(400, gin.H{"error": "invalid payload"})
			return
		}
	retryLoad:
		var item KV
		err := db.First(&item, "key = ?", key).Error
		if err != nil {
			if err == gorm.ErrRecordNotFound {
				item = KV{Key: key, Value: body.Value, Version: 1}
				if err := db.Create(&item).Error; err != nil {
					if strings.Contains(strings.ToLower(err.Error()), "unique constraint failed") {
						goto retryLoad
					}
					c.JSON(500, gin.H{"error": "database error"})
					return
				}
				c.JSON(200, gin.H{"key": key, "value": body.Value, "version": item.Version, "updatedAt": item.UpdatedAt.UnixMilli()})
				return
			}
			c.JSON(500, gin.H{"error": "database error"})
			return
		}
		if body.ExpectedVersion != nil && *body.ExpectedVersion != item.Version {
			c.JSON(409, gin.H{
				"error":     "version_conflict",
				"key":       item.Key,
				"version":   item.Version,
				"updatedAt": item.UpdatedAt.UnixMilli(),
			})
			return
		}
		item.Value = body.Value
		item.Version = item.Version + 1
		if err := db.Save(&item).Error; err != nil {
			c.JSON(500, gin.H{"error": "database error"})
			return
		}
		c.JSON(200, gin.H{"key": key, "value": body.Value, "version": item.Version, "updatedAt": item.UpdatedAt.UnixMilli()})
	})

	api.DELETE("/:key", func(c *gin.Context) {
		key := c.Param("key")
		if !allowedKey(key) {
			c.JSON(403, gin.H{"error": "forbidden"})
			return
		}
		if err := db.Delete(&KV{}, "key = ?", key).Error; err != nil {
			c.JSON(500, gin.H{"error": "database error"})
			return
		}
		c.Status(204)
	})

	api.GET("/meta", func(c *gin.Context) {
		var items []KV
		prefix := c.Query("prefix")
		if prefix == "" {
			c.JSON(400, gin.H{"error": "prefix_required"})
			return
		}
		err := db.Select("key", "version", "updated_at").Where("key LIKE ?", prefix+"%").Find(&items).Error
		if err != nil {
			c.JSON(500, gin.H{"error": "database error"})
			return
		}
		meta := make(map[string]gin.H, len(items))
		for _, it := range items {
			meta[it.Key] = gin.H{
				"version":   it.Version,
				"updatedAt": it.UpdatedAt.UnixMilli(),
			}
		}
		c.JSON(200, meta)
	})
}
