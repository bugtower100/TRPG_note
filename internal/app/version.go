package app

var appVersion = "v0.0.0"

func SetAppVersion(value string) {
	if value != "" {
		appVersion = value
	}
}
