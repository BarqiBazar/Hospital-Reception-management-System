/**
 * Design document for staff
 */
const staffDesignDoc = {
    _id: '_design/staff',
    views: {
        byUsername: {
            map: function(doc){
                if(!doc._deleted){
                    emit(doc.username, null);   
                }
            }.toString()
        },
        byAdminIdUsernameCnicAndContactNumber: {
            map: function(doc){
                if(!doc._deleted){
                    emit([doc.adminId, doc.username], null);  
                    emit([doc.adminId, doc.cnic], null);       
                    emit([doc.adminId, doc.contactNumber], null);  
                }
            }.toString()
        },        
        byAdminId: {
            map: function(doc){
                if(!doc._deleted){
                    emit(doc.adminId, doc)
                }
            }.toString()
        },
        byUserIdAndId: {
            map: function (doc) {
              emit([doc.adminId, doc._id], {
                _id: doc._id,
                name: doc.name,
                username: doc.username,
                role: doc.role,
                permissions: doc.permissions,
              });
            }.toString(),
          },
    }
}

module.exports = {
    staffDesignDoc
}