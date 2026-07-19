/**
 * Design document for admin
 */
const adminDesignDoc = {
    _id: '_design/admin',
    views: {
        byEmail: {
            map: function(doc){
                if(!doc._deleted){
                    emit(doc.email,null)
                }
            }.toString()
        },
    }
}

module.exports = {
    adminDesignDoc
}