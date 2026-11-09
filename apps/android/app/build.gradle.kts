plugins {
    id("com.android.application")
}

android {
    namespace = "net.tethernet.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "net.tethernet.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 2
        versionName = "0.2.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    packaging {
        jniLibs { useLegacyPackaging = false }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // Built-in Tailscale: the Go library from apps/net/mobile, built with `gomobile bind` (see apps/README.md).
    implementation(files("libs/tnmobile.aar"))
    implementation("androidx.webkit:webkit:1.14.0")
}
