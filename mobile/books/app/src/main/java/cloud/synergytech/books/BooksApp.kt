package cloud.synergytech.books

import android.app.Application
import cloud.synergytech.books.data.SessionVault

class BooksApp : Application() {
    val vault by lazy { SessionVault(this) }
}
