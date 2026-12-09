plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Versión: la pone la compilación de GitHub Actions (ver .github/workflows/android.yml).
//   PANEL_VERSION_NAME = el tag sin la "v" (v1.2.0 -> 1.2.0) o "0.<número de ejecución>"
//   PANEL_VERSION_CODE = el número de ejecución (siempre crece)
// Al compilar a mano queda 0.0-local / 1.
val versionNombre = System.getenv("PANEL_VERSION_NAME")?.takeIf { it.isNotBlank() } ?: "0.0-local"
val versionCodigo = System.getenv("PANEL_VERSION_CODE")?.toIntOrNull() ?: 1

// Firma de release: solo si el entorno trae el keystore (en Actions sale de los secretos del
// repositorio). Nada de esto se guarda en el repo. Sin keystore, "release" no se puede firmar:
// se compila "debug".
val keystoreRuta = System.getenv("PANEL_KEYSTORE")?.takeIf { it.isNotBlank() && file(it).isFile }

android {
    namespace = "net.panelcelular.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "net.panelcelular.app"
        minSdk = 21
        targetSdk = 36
        versionCode = versionCodigo
        versionName = versionNombre
    }

    signingConfigs {
        if (keystoreRuta != null) {
            create("release") {
                storeFile = file(keystoreRuta)
                storePassword = System.getenv("PANEL_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("PANEL_KEY_ALIAS")
                keyPassword = System.getenv("PANEL_KEY_PASSWORD") ?: System.getenv("PANEL_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        // La app no se publica en Google Play: sus reglas de tienda no aplican.
        checkReleaseBuilds = false
        abortOnError = false
    }
}

kotlin {
    jvmToolchain(17)
}

// Una sola dependencia: ZXing «core» (Apache 2.0), que lee el código QR de emparejar por Wi-Fi.
// Es solo cálculo (sin Google Play Services ni permisos). La 3.3.3 es la última que funciona en
// Android 5 (minSdk 21) sin más ajustes; las 3.4+ piden Android 7.
dependencies {
    implementation("com.google.zxing:core:3.3.3")
}
